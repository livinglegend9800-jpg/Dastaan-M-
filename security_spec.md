# Dastaan M+ Firestore Security Specification

## 1. Data Invariants
1. Public users (including guests) may ONLY read `content`, `episodes`, and `channels` documents where `verificationStatus == 'approved'` and `isPublished == true`. Pending, draft, or rejected items are strictly readable only by verified administrators.
2. Users may ONLY read and write their own `users/{userId}` preferences, `users/{userId}/private/info` PII, `users/{userId}/watchlist/{itemId}`, and `users/{userId}/history/{historyId}` documents, and must have `request.auth.token.email_verified == true`.
3. Users CANNOT self-assign administrator roles or write to `/admins/{adminId}` or `/auditLogs/{logId}`.
4. Document IDs must match `^[a-zA-Z0-9_\\-]+$` and stay within `<= 128` characters.
5. All string fields enforce explicit `.size()` bounds and arrays enforce `.size() <= 20`.
6. Every timestamp on creation/update validates against `request.time`, and immutable fields (`uid`, `userId`, `createdAt`, `id`) cannot change after creation.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unverified Admin Email Spoof**: `{ auth: { uid: "u1", token: { email: "livinglegend9800@gmail.com", email_verified: false } } }` writing to `/content/d1`.
2. **Self-Assigned Admin Privilege Escalation**: User `u1` creating `/admins/u1` with `{ uid: "u1", email: "u1@example.com", role: "super_admin" }`.
3. **PII Cross-User Read**: Authenticated user `u2` reading `/users/u1/private/info`.
4. **Unpublished Pending Content Read by Public/Guest**: Unauthenticated or ordinary user reading `/content/pending_1` where `verificationStatus == 'pending_verification'`.
5. **Shadow Field Injection on Watchlist**: User `u1` creating `/users/u1/watchlist/w1` with extra `{ isAdmin: true }` field.
6. **ID Poisoning**: Creating `/users/u1/watchlist/` with 500-char ID or invalid characters `../admin`.
7. **Owner Spoofing in History**: User `u1` creating `/users/u1/history/h1` with `userId: "u2"`.
8. **Immutable Field Mutation**: User `u1` updating `/users/u1/private/info` and modifying `createdAt` or `uid`.
9. **Array Overflow Denial of Wallet**: Admin/attacker writing `genres` array with 100 items to `/content/c1`.
10. **Fake Timestamp Injection**: User `u1` creating `/users/u1/history/h1` with `updatedAt` in the past instead of `request.time`.
11. **Non-Admin Content Deletion**: Regular signed-in user attempting `delete` on `/content/c1`.
12. **Audit Log Tampering**: Regular user or editor attempting `update` or `delete` on `/auditLogs/log1`.
