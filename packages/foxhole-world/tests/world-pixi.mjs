import { registerHooks } from 'node:module';

// The region controller lives in the extension workspace. Resolve its Pixi
// imports from this suite so it shares the same classes as the world runtime.
const extension = new URL('../../extensions/foxhole/', import.meta.url).href;
registerHooks({
    resolve(specifier, context, next) {
        if (context.parentURL?.startsWith(extension) && (specifier === '@pixi/3d' || specifier === 'pixi.js')) {
            return next(specifier, { ...context, parentURL: import.meta.url });
        }
        return next(specifier, context);
    },
});
