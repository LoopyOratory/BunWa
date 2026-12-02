/**
 * BunWa reads `BUNWA_*` environment variables.
 *
 * Older deployments used a different prefix. That compatibility proxy has
 * been removed so every runtime setting has one canonical name; update your
 * environment to the `BUNWA_*` spelling before starting this build.
 */
export function installBunwaEnvAlias(): void {}

installBunwaEnvAlias();
