import UIKit
import CommonCrypto
import CryptoKit
import LocalAuthentication
import WebKit

private enum ProtectionError: Error { case unavailable }

private enum Vault {
    static func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "online.alisterbank.admin.v1",
         kSecAttrAccount as String: name]
    }

    static func read(_ name: String) throws -> Data? {
        var fields = query(name)
        fields[kSecReturnData as String] = true
        var value: CFTypeRef?
        let status = SecItemCopyMatching(fields as CFDictionary, &value)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let bytes = value as? Data else { throw ProtectionError.unavailable }
        return bytes
    }

    static func save(_ name: String, _ value: Data) throws {
        var fields = query(name)
        let change = [kSecValueData as String: value]
        let status = SecItemUpdate(fields as CFDictionary, change as CFDictionary)
        if status == errSecSuccess { return }
        guard status == errSecItemNotFound else { throw ProtectionError.unavailable }
        fields[kSecValueData as String] = value
        fields[kSecAttrAccessible as String] = kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly
        guard SecItemAdd(fields as CFDictionary, nil) == errSecSuccess else { throw ProtectionError.unavailable }
    }
}

private struct PINRecord: Codable {
    let verifier: Data
    var failures = 0
    var nextTry = Date.distantPast

    static func current() throws -> Self {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("enrollment.bin")
        if let data = try Vault.read("pin") {
            // A reinstall may never reset the PIN or clear a lockout.
            try? FileManager.default.removeItem(at: file)
            return try JSONDecoder().decode(Self.self, from: data)
        }
        let verifier = try Data(contentsOf: file)
        guard verifier.count == 56, try Vault.read("keys") == nil else { throw ProtectionError.unavailable }
        let record = Self(verifier: verifier)
        try record.persist()
        try FileManager.default.removeItem(at: file)
        return record
    }

    func persist() throws { try Vault.save("pin", JSONEncoder().encode(self)) }

    mutating func check(_ digits: String) throws -> Bool {
        guard nextTry <= Date(), verifier.count == 56 else { return false }
        failures += 1
        if failures >= 5 {
            nextTry = Date().addingTimeInterval(min(3600, 30 * pow(2, Double(min(failures - 5, 7)))))
        }
        try persist()
        let salt = Array(verifier.prefix(24))
        var output = [UInt8](repeating: 0, count: 32)
        let result = CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), digits, digits.utf8.count,
                                           salt, salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                                           600000, &output, 32)
        guard result == kCCSuccess else { throw ProtectionError.unavailable }
        var diff: UInt8 = 0
        for (a, b) in zip(output, verifier.suffix(32)) { diff |= a ^ b }
        guard diff == 0 else { return false }
        failures = 0
        nextTry = .distantPast
        try persist()
        return true
    }
}

private typealias SigningKey = SecureEnclave.P256.Signing.PrivateKey

struct PhoneKeys: Codable {
    let login: Data
    let action: Data
    let loginKey: String
    let actionKey: String
    var deviceId: String {
        let hash = SHA256.hash(data: Data((loginKey + actionKey).utf8))
        return "ios-" + hash.map { String(format: "%02x", $0) }.joined()
    }

    static func existing() throws -> Self? {
        guard let bytes = try Vault.read("keys") else { return nil }
        return try JSONDecoder().decode(Self.self, from: bytes)
    }

    static func enroll(context: LAContext) throws -> Self {
        guard SecureEnclave.isAvailable,
              let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly,
                                                          [.privateKeyUsage, .biometryCurrentSet], nil) else {
            throw ProtectionError.unavailable
        }
        let login = try SigningKey()
        let action = try SigningKey(accessControl: access, authenticationContext: context)
        // Verify the biometric key locally before requesting approval. No admin operation is sent.
        let test = Data(UUID().uuidString.utf8)
        let signature = try action.signature(for: test)
        guard action.publicKey.isValidSignature(signature, for: test) else { throw ProtectionError.unavailable }
        let keys = Self(login: login.dataRepresentation, action: action.dataRepresentation,
                        loginKey: login.publicKey.derRepresentation.base64EncodedString(),
                        actionKey: action.publicKey.derRepresentation.base64EncodedString())
        try Vault.save("keys", JSONEncoder().encode(keys))
        return keys
    }

    func verifyExport(_ image: Data, context: LAContext) throws {
        let key = try SigningKey(dataRepresentation: action, authenticationContext: context)
        _ = try key.signature(for: image)
    }

    func sign(_ fields: [String: String], context: LAContext?, deletingUser: Bool = false) throws -> [String: String] {
        let time = String(Int64(Date().timeIntervalSince1970 * 1000))
        let key = try SigningKey(dataRepresentation: context == nil ? login : action, authenticationContext: context)
        let domain = deletingUser ? "alister-admin-delete-user-v1" : "alister-admin-v1"
        let text = [domain, time, fields["method"]!, fields["path"]!,
                    fields["session"]!, fields["body"]!].joined(separator: "\n")
        let signature = try key.signature(for: Data(text.utf8))
        return ["time": time, "signature": signature.derRepresentation.base64EncodedString()]
    }
}

@MainActor
final class FaceCheck {
    private var current: LAContext?
    private var busy = false

    func cancel() { current?.invalidate(); current = nil }

    func run(on owner: UIViewController, reason: String, operation: @escaping (LAContext) throws -> Void,
             cancelled: @escaping () -> Void) {
        guard !busy, owner.viewIfLoaded?.window != nil else { cancelled(); return }
        busy = true
        let context = LAContext()
        current = context
        context.localizedFallbackTitle = ""
        context.touchIDAuthenticationAllowableReuseDuration = 0
        Task { @MainActor [weak self, weak owner] in
            guard let self, let owner else { cancelled(); return }
            defer { context.invalidate(); self.busy = false; self.current = nil }
            do {
                var error: NSError?
                guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error),
                      context.biometryType == .faceID else { throw error ?? ProtectionError.unavailable }
                let ok = try await context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason)
                guard ok, self.current === context, owner.view.window != nil else { cancelled(); return }
                try operation(context)
            } catch {
                guard self.current === context, owner.view.window != nil, owner.presentedViewController == nil else {
                    cancelled(); return
                }
                let message = (error as? LAError)?.code == .biometryLockout
                    ? "Unlock your iPhone with its passcode to restore Face ID, then try again."
                    : "No change was sent. Look at your iPhone and retry. Check Face ID permissions in Settings if needed."
                let alert = UIAlertController(title: "Face ID required", message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in cancelled() })
                alert.addAction(UIAlertAction(title: "Retry", style: .default) { [weak self, weak owner] _ in
                    guard let self, let owner else { cancelled(); return }
                    self.run(on: owner, reason: reason, operation: operation, cancelled: cancelled)
                })
                owner.present(alert, animated: true)
            }
        }
    }
}

final class PINController: UIViewController {
    private let input = UITextField()
    private let hint = UILabel()
    let face = FaceCheck()
    var unlocked: ((PhoneKeys) -> Void)?
    var verifiedDeletionPIN: (() -> Void)?
    var cancelled: (() -> Void)?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(white: 0.065, alpha: 1)
        let icon = UIImageView(image: UIImage(named: "Alister"))
        icon.layer.cornerRadius = 20
        icon.clipsToBounds = true
        let title = UILabel()
        title.text = verifiedDeletionPIN == nil ? "Alister Admin" : "Delete user"
        title.font = .systemFont(ofSize: 24, weight: .semibold)
        hint.font = .preferredFont(forTextStyle: .subheadline)
        hint.textAlignment = .center
        hint.numberOfLines = 0
        hint.textColor = .lightGray
        hint.text = verifiedDeletionPIN == nil ? "Enter your PIN" : "Enter your app PIN to continue to Face ID."
        input.keyboardType = .numberPad
        input.textAlignment = .center
        input.isSecureTextEntry = true
        input.font = .monospacedDigitSystemFont(ofSize: 30, weight: .medium)
        input.backgroundColor = UIColor(white: 0.13, alpha: 1)
        input.layer.cornerRadius = 14
        input.accessibilityLabel = "Admin PIN"
        input.addTarget(self, action: #selector(entered), for: .editingChanged)
        let stack = UIStackView(arrangedSubviews: [icon, title, hint, input])
        if verifiedDeletionPIN != nil {
            let cancelButton = UIButton(type: .system)
            cancelButton.setTitle("Cancel deletion", for: .normal)
            cancelButton.addTarget(self, action: #selector(cancelDeletion), for: .touchUpInside)
            cancelButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
            stack.addArrangedSubview(cancelButton)
        }
        stack.axis = .vertical
        stack.spacing = 16
        stack.alignment = .center
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        let area = view.safeAreaLayoutGuide
        let center = stack.centerYAnchor.constraint(equalTo: area.centerYAnchor, constant: -92)
        center.priority = .defaultHigh
        NSLayoutConstraint.activate([
            icon.widthAnchor.constraint(equalToConstant: 96), icon.heightAnchor.constraint(equalToConstant: 96),
            input.widthAnchor.constraint(equalToConstant: 208), input.heightAnchor.constraint(equalToConstant: 56),
            stack.leadingAnchor.constraint(equalTo: area.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: area.trailingAnchor, constant: -24),
            stack.topAnchor.constraint(greaterThanOrEqualTo: area.topAnchor, constant: 8), center
        ])
        do { _ = try PINRecord.current() } catch { hint.text = "Unlock your iPhone and run the Mac installer again." }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        input.becomeFirstResponder()
    }

    @objc private func cancelDeletion() {
        input.text = nil
        input.resignFirstResponder()
        dismiss(animated: true, completion: cancelled)
    }

    @objc private func entered() {
        guard let value = input.text else { return }
        guard value.utf8.count <= 4, value.utf8.allSatisfy({ (48...57).contains($0) }) else { input.text = ""; return }
        guard value.count == 4 else { return }
        input.text = ""
        do {
            var record = try PINRecord.current()
            guard try record.check(value) else {
                let wait = Int(ceil(record.nextTry.timeIntervalSinceNow))
                hint.text = wait > 0 ? "Try again in \(wait) seconds" : "Incorrect PIN. Try again."
                return
            }
            input.resignFirstResponder()
            if let verifiedDeletionPIN {
                input.isEnabled = false
                dismiss(animated: true, completion: verifiedDeletionPIN)
                return
            }
            if let keys = try PhoneKeys.existing() { unlocked?(keys); return }
            hint.text = "Verify Face ID to set up this iPhone"
            face.run(on: self, reason: "Set up Face ID for admin changes", operation: { [weak self] context in
                let keys = try PhoneKeys.enroll(context: context)
                self?.unlocked?(keys)
            }, cancelled: { [weak self] in
                self?.hint.text = "Enter your PIN to retry setup"
                self?.input.becomeFirstResponder()
            })
        } catch { hint.text = "Unlock your iPhone and run the Mac installer again." }
    }
}

// The content controller retains its handler. Keep only a weak link to the panel.
final class PhoneBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var panel: AdminViewController?
    init(_ panel: AdminViewController) { self.panel = panel }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let panel else { replyHandler(nil, "Locked"); return }
        panel.handle(message, reply: replyHandler)
    }
}
