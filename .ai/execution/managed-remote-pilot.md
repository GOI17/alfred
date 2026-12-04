# Managed remote access pilot (#254)

Two invitation-only slots. A Free Worker and D1 bind precreated named tunnels to
persistent Workspace Ed25519 identities. No administrative Cloudflare token in
the runtime. The invitation is bound atomically, so the same installation can
recover from an interrupted claim without granting another device the slot.

Workspace only contacts the service after explicit local authenticated consent.
The connector is pinned and verified, and reads its token from a private file.
Pilot targets macOS/Linux ARM64 and x64 on loopback HTTP and port 4310. Manual
mode remains available and has precedence. Restart preserves the assignment;
users reconnect explicitly. Operator revocation rotates/deletes the named tunnel.

Acceptance: two fresh installations connect over HTTPS with independent sessions;
two distinct stable hostnames; QR single use; SSE over a separate network; third
claim rejected; local operation after disconnect or provisioning failure. Unit
checks do not substitute for the live two-device test.
