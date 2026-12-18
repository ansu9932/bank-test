# WhatsApp banking pilot

A single dedicated WhatsApp test number can be linked from **Admin → WhatsApp Banking**.
Do not link a personal account. WAHA is an unofficial linked-device client. WhatsApp can restrict the account. Pairing grants access to incoming messages, including messages the reply service ignores. Keep any real customer rollout subject to an approved WhatsApp Business integration, account ownership checks and a privacy review.

## Run a private test

1. Sign in as a super-admin from an approved device. Select **Show pairing QR**. On the test phone open WhatsApp → Linked devices → Link a device and scan the code on the other screen. Never send a screenshot of the code to anyone.
2. Check the number and **Private test** label. Select **Copy test link** and open it on a second WhatsApp account. Send the prefilled invitation. Plain greetings from other chats receive no reply during private testing.
3. The sender must match a single active USD account with completed setup, approved KYC and a verified email. Reply in the same chat with the complete single-use `CHAT-` code emailed to that account. Never send login, payment or recovery codes. After the welcome, try 1, 2, 3, HINDI, 4, ENGLISH, MENU and STOP. The admin preview uses synthetic values and sends nothing.
4. Keep the channel private for testing. **Publish on website** asks for confirmation and makes the connected number visible in the homepage hero, Contact and public footer. Opening the link prepares a greeting. The visitor must tap Send. **Return to private test** removes public discovery and resets active chats. An open website refreshes the link within a minute or on return to the tab.
5. **Disconnect** signs the device out and removes this session. Check Linked devices on the phone. If the server is unreachable, unlink directly on the phone. Restart pairing for a new invitation.

Only the private pilot has read access. Publication clears active sessions and enables only the public guide. Private customers can see their first name, balance, last five transactions, a 30-day summary, card and cheque book request status, transfer limits, KYC, interest rate, open ticket count, two-factor status, payee count, account type and spending. EMI and SIP estimates use hypothetical USD amounts. The service does not disclose account or card numbers, counterparty details, ID documents or ticket contents. Transfers, card changes, full statement downloads and other actions keep their existing NetBanking controls.

Each email code expires after five minutes. Five incorrect attempts invalidate it. RESEND replaces a pending code after a minute. A successful verification or menu request starts a fresh 20-minute inactivity window. STOP ends access immediately and cancels pending codes. Send HI to request a new code after signing out or timing out. Hourly and daily limits still apply. The API rechecks the original contact, active status and linked phone on every read. Restarting the API or relay requires fresh verification. Messages already sent can remain in WhatsApp.

An invitation is separate from a banking session. The relay remembers a keyed hash for senders who presented the private invitation so HI still works when the 30-minute language preference has expired. Disconnecting, changing the linked identity or switching publication mode clears these hashes. A temporary test alias accepted through HI alone is never added to the invitation list. Uninvited senders get no reply. An invited sender without a matching account gets the generic email prompt and cannot access account data.

An optional owner-only `backend/.channel-test.json` pairing permits one test sender to use HI with a specific linked device for at most 24 hours. The keyed binding includes the customer and unchanged registered contact. A conflicting registration invalidates the pairing. Email verification is still mandatory and SMS delivery is unaffected. Remove the file to withdraw the test immediately. Never commit it.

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
