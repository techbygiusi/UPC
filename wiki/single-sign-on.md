# Single sign-on and two-factor

## Two-factor authentication (MFA)

Every account can protect its sign-in with a code from an authenticator app (TOTP) in their *Settings*. Administrators can require it for everybody under *Admin › Settings › Portal settings*. The admin mode needs a strong sign-in (MFA or single sign-on) by default, see `ADMIN_MODE_REQUIRE_STRONG` in [Configuration](configuration.md).

Details: [Two-factor and devices](guide/security.md).

## Pocket ID (OIDC)

UPC can sign users in through [Pocket ID](https://pocket-id.org), a passkey-based OpenID Connect provider. Any standard OIDC provider works the same way.

1. In Pocket ID create an OIDC client:
   - Callback URL: `https://upc.example.com/api/auth/oidc/callback`
   - Note the client ID and the client secret.
2. In UPC open *Pocket ID* in the administration menu (next to Pangolin), switch it on and enter the issuer URL of your Pocket ID, the client ID, the client secret and the portal address (`https://upc.example.com`).
3. Save and test the sign-in in a private window.
4. Users link their account in their *Settings* ("Sign in with Pocket ID"), or sign in with Pocket ID directly when their e-mail address matches.

Keep at least one administrator with a password and MFA, so you can still sign in if the provider is unreachable.
