import { Google } from 'arctic'
import type { GoogleOAuthClient } from '../db/client'

export interface GoogleDriveOAuthClient {
  authorizationUrl(input: { state: string; clientId: string; redirectUri: string }): URL
  exchange(input: { code: string; clientId: string; clientSecret: string; redirectUri: string }): Promise<{ refreshToken: string; accessToken: string }>
}

export const googleDriveOAuthClient: GoogleDriveOAuthClient = {
  authorizationUrl({ state, clientId, redirectUri }) {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state }).toString()
    return url
  },
  async exchange({ code, clientId, clientSecret, redirectUri }) {
    const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' }) })
    if (!response.ok) throw new Error('Google Drive OAuth exchange failed')
    const result = await response.json() as { refresh_token?: string; access_token?: string }
    if (!result.refresh_token || !result.access_token) throw new Error('Google did not return Drive OAuth tokens')
    return { refreshToken: result.refresh_token, accessToken: result.access_token }
  },
}

export const mockGoogleDriveOAuthClient: GoogleDriveOAuthClient = {
  authorizationUrl: ({ state }) => new URL(`https://mock.google.invalid/authorize?${new URLSearchParams({ state })}`),
  exchange: async () => ({ refreshToken: `mock-refresh-${crypto.randomUUID()}`, accessToken: `mock-access-${crypto.randomUUID()}` }),
}

export const googleOAuthClient: GoogleOAuthClient = {
  authorizationUrl({ state, verifier, redirectUri, clientId, clientSecret }) {
    return new Google(clientId, clientSecret, redirectUri).createAuthorizationURL(state, verifier, ['openid', 'email', 'profile'])
  },
  async exchange({ code, verifier, redirectUri, clientId, clientSecret }) {
    const response = await new Google(clientId, clientSecret, redirectUri).validateAuthorizationCode(code, verifier)
    const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${response.accessToken()}` } })
    if (!profileResponse.ok) throw new Error('Google user profile request failed')
    const profile = await profileResponse.json() as { sub?: string; email?: string; email_verified?: boolean; name?: string; picture?: string }
    if (!profile.sub || !profile.email || !profile.email_verified || !profile.name) throw new Error('Google account profile is incomplete or unverified')
    return { sub: profile.sub, email: profile.email, name: profile.name, picture: profile.picture }
  },
}
