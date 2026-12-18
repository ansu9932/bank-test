# WhatsApp banking pilot

A single dedicated WhatsApp test number can be linked from **Admin → WhatsApp Banking**.
Do not link a personal account. WAHA is an unofficial linked-device client. WhatsApp can restrict the account. Pairing grants access to incoming messages, including messages the reply service ignores. Keep any real customer rollout subject to an approved WhatsApp Business integration, account ownership checks and a privacy review.

## Run a private test

1. Sign in as a super-admin from an approved device. Select **Show pairing QR**. On the test phone open WhatsApp → Linked devices → Link a device and scan the code on the other screen. Never send a screenshot of the code to anyone.
2. Check the number and **Private test** label. Select **Copy test link** and open it on a second WhatsApp account. Send the prefilled invitation. Plain greetings from other chats receive no reply during private testing.
3. Try 2, 3, HINDI, 4, ENGLISH, MENU and STOP. The preview runs the same templates without sending anything. Chats expire after 30 minutes of inactivity. To restart a private chat, send the invitation again.
4. Keep the channel private for testing. **Publish on website** asks for confirmation and makes the connected number visible in the homepage hero, Contact and public footer. Opening the link prepares a greeting. The visitor must tap Send. **Return to private test** removes public discovery and resets active chats. An open website refreshes the link within a minute or on return to the tab.
5. **Disconnect** signs the device out and removes this session. Check Linked devices on the phone. If the server is unreachable, unlink directly on the phone. Restart pairing for a new invitation.

No transfers, payments, document collection, password resets or account lookups happen inside the bot. No messages are sent proactively. Links use fixed destinations on the application domain and contain no bearer credentials. Account actions retain their normal website sign-in and verification checks. This pilot cannot confirm that a WhatsApp number belongs to a bank customer.

## Deployment

Use a Linux x86-64 Docker host with Compose and OpenSSL. The bank API and relay must share a host and effective user ID 1000. Copy the three JS files, compose.yaml and setup.sh into a dedicated private directory outside the bank API. The API must see its backend directory as a bind mount. From the relay directory, run the following with host administration privileges, replacing the path with the actual backend directory.

```sh
bash setup.sh /absolute/path/to/backend/.channel
docker compose ps
```

The setup script creates separate random secrets on the host. Protect the host, .secrets and .state as linked-device credentials. The pinned images use a dedicated network without published ports. The only bank connection is an owner-only Unix socket. Both the webhook and WAHA API travel over the same private loopback interface. WAHA receives a SHA-512 digest of its access key. The relay checks signed webhook bytes, timestamps and session identity. The only outbound message is a fixed response to the originating individual chat. Inbound media, group, status and broadcast messages are ignored.

The WhatsApp encryption endpoint is the linked WAHA instance. It and the relay can read plaintext. Host administrators with sufficient privileges may access the linked session. No additional end-to-end encryption is claimed. Chat text and media are excluded from application logs and the relay database. The device engine needs its own persistent session keys and protocol state. The relay stores keyed hashes of message IDs and senders for ten minutes for replay protection and rate limits, language and hashed sender for 30 minutes, and local pairing / publication state. Expired hashes are purged each minute. Counts are in memory. Retry a failed send with a fresh message. Ambiguous delivery is never blindly retried.

Test from the repository root with Node 22.13+ and the backend dependencies installed.

```sh
node --test channel/test/*.test.js backend/test/*.test.js
```

When replacing bind-mounted source files, recreate both pilot containers together. To roll back, disconnect from the phone, run `docker compose down` in the pilot directory and restore the previous web and backend releases. The public endpoint returns a null number whenever the relay is unavailable.

[WAHA sessions](https://waha.devlike.pro/docs/how-to/sessions/) · [Signed events](https://waha.devlike.pro/docs/how-to/events/) · [WhatsApp Business messaging policy](https://business.whatsapp.com/policy)
