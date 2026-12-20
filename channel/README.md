# WhatsApp banking

Use a dedicated number in **Admin → WhatsApp Banking**. The linked service can read incoming messages, typed email addresses, chat codes and outbound replies. WAHA is an unofficial linked-device client. WhatsApp can restrict the account.

## Connect, test and publish

1. From an approved super-admin browser select **Show pairing QR**. On the phone open **WhatsApp → Linked devices → Link a device** and scan the QR on the other screen. Keep the QR private.
2. Check the number and **Private test** label. Open **Copy test link** on a second WhatsApp account and send the invitation. In private mode strangers get no reply. The preview uses sample values and sends nothing.
3. Select **Publish on website** and confirm the number. Customers can now send HI from their registered numbers. The homepage, Contact, footer and copied public chat link use the same live destination. A tap opens WhatsApp with a greeting ready to send. A hidden or disconnected number has no public chat destination.
4. To switch numbers, **Disconnect**, pair the new phone, check the number and **Publish on website**. No forwarding or code changes are required. A new pairing starts private. Previous sessions, pending codes and invitations are invalidated. If the server is unreachable, unlink directly on the phone. Messages already delivered can remain in WhatsApp.
5. **Return to private test** hides the public link and ends current sessions. An open website refreshes link visibility within a minute or when the visitor returns to the tab. The link itself resolves the currently published destination on each click.

## Verify in chat

After verification, send **16** or **loan summary** for the separate USD test ledger. Up to five loans appear with the outstanding balance, EMI, last payment, next unpaid installment, arrears and return count. The signed-in Loans page lists all records. The linked chat service can read these replies. Never send loan codes, signatures or evidence through chat.

- The sender must match exactly one active USD account with completed setup, approved KYC and verified email. A published greeting with no eligible match gets a generic no-linked-account reply and no banking menu. Only signed individual sender identities are used for lookup.
- Enter the registered email in the same chat. Five incorrect matches within 15 minutes pause new attempts until the window ends. Only a match triggers a code, sent to the address stored on the account. The address is never echoed.
- Reply with the complete single-use `CHAT-` code from that email within five minutes. Never send login, payment or recovery codes. Five incorrect attempts invalidate the challenge. RESEND replaces a pending code after a minute. Mail limits apply across linked numbers.
- After the welcome, try 1, 2, 3, HINDI, 4, ENGLISH, MENU and STOP. A verified menu request starts a fresh 20-minute inactivity window. STOP immediately ends access and cancels pending verification. Send HI and verify again after logout or expiry. The API rechecks the account and original contact on every read. Restarting the API or relay also requires fresh verification.

Verified customers can see their first name, balance, last five transactions, a 30-day summary, card and cheque book request status, transfer limits, KYC, interest rate, open ticket count, two-factor status, payee count, account type and spending. EMI and SIP estimates use hypothetical USD amounts. No account or card numbers, counterparty details, ID documents or ticket contents are returned. Transfers, card changes, full statement downloads and other actions keep their existing NetBanking controls.

An invitation is separate from a banking session. The relay remembers a keyed hash for senders who presented a private invitation so HI still works after the 30-minute language preference expires. Disconnecting, changing the linked identity or switching publication mode clears those hashes.

In private mode only, an optional owner-only `backend/.channel-test.json` pairing permits one test sender to use HI with a specific linked device for at most 24 hours. The keyed binding includes the customer and unchanged registered contact. A conflicting registration invalidates the pairing. Email verification is still mandatory and SMS delivery is unaffected. Remove the file to withdraw the test immediately. Never commit it.


## Deployment

Use a Linux x86-64 Docker host with Compose and OpenSSL. The bank API and relay must share a host and effective user ID 1000. Copy all JS files in this directory, compose.yaml and setup.sh into a dedicated private directory outside the bank API. Use the actual host paths to the API's backend and writable logs mounts. Start or restart the primary API process after creating the dedicated socket directories.

```sh
bash setup.sh /absolute/path/to/backend/.channel /absolute/path/to/logs/.channel-banking
docker compose ps
```

The setup script creates separate random secrets on the host. Protect the host, .secrets and .state as linked-device credentials. The pinned images use a dedicated network without published ports. Two owner-only Unix sockets carry admin controls and a limited set of banking requests. The relay has no database or email credentials. WAHA has no mount for either socket. Both the webhook and WAHA API travel over the same private loopback interface. WAHA receives a SHA-512 digest of its access key. The relay checks signed webhook bytes, timestamps and session identity. The only outbound message is a fixed response to the originating individual chat. Inbound media, group, status and broadcast messages are ignored.

The WhatsApp encryption endpoint is the linked WAHA instance. It and the relay can read plaintext. Host administrators with sufficient privileges may access the linked session. No additional end-to-end encryption is claimed. Chat text and media are excluded from application logs and the relay database. The device engine needs its own persistent session keys and protocol state. The relay stores keyed hashes of message IDs and senders for ten minutes for replay protection and rate limits, language and hashed sender for 30 minutes, and local pairing / publication state. Expired hashes are purged each minute. Counts are in memory. Retry a failed send with a fresh message. Ambiguous delivery is never blindly retried.

Test from the repository root with Node 22.13+ and the backend dependencies installed.

```sh
node --test channel/test/*.test.js backend/test/*.test.js
```

When replacing bind-mounted source files, recreate both pilot containers together. To roll back, disconnect from the phone, run `docker compose down` in the pilot directory and restore the previous web and backend releases. The public endpoint returns a null number whenever the relay is unavailable.

[WAHA sessions](https://waha.devlike.pro/docs/how-to/sessions/) · [Signed events](https://waha.devlike.pro/docs/how-to/events/) · [WhatsApp Business messaging policy](https://business.whatsapp.com/policy)
