export function resolveLoginRedirect(redirect: string | null | undefined): string {
  return redirect?.startsWith('/') && !redirect.startsWith('//') ? redirect : '/families'
}
