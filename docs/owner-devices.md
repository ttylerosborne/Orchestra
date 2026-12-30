# Signing in from an app of your own

A browser signs in with a cookie. An app on Tyler's own phone gets a token instead: it sends the password once, keeps the token somewhere safe (the Keychain on an iPhone), and never needs the password again.

These endpoints are not part of `/api/v1`, because no agent key may use them. Errors look the same: `{ "error": { "code", "message" } }`.

| Call | Send | Get |
|---|---|---|
| `POST /api/device` | `{ "password", "name" }`. The name (60 characters at most) is what Settings and history call the device | 201 with `{ token, device: { id, name, created_at, last_used_at } }`. The token is only shown this once |
| `POST /api/device/session` | The token | 204 and the session cookie, for an app that shows the web screens |
| `DELETE /api/device` | The token | 204. The device is signed out for good |

Send the token as `Authorization: Bearer ord_...`. It also works on every endpoint of `/api/v1`, where the caller is then Tyler himself, and history says which device it was. It does not work on `/api/mcp`, which is for agents.

- A wrong password is a 401 with the code `wrong_password`. Tries count toward the same limit as the sign-in page: after 10 wrong ones in 15 minutes it is a 429.
- A token works until it is revoked in Settings, "Sign out everywhere" is used, or it goes unused for 90 days. Then every call is a 401 with the code `unauthorized`, and the app should ask for the password again.
- A session made from a token ends when the token does. Signing out in that session signs the device out too.
- An app that shows the web screens should not let him sign in on the web page `/login`: that makes a plain browser session, which revoking the device doesn't end. When the web view lands there, call `POST /api/device/session` again, and ask for the password in the app if that is a 401.
- Changing `ORCHESTRA_PASSWORD` does not sign devices out. Use "Sign out everywhere" for that.
- Only a hash of the token is stored.
