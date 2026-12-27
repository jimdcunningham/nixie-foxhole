import * as sdk from '@nixiejs/extension-sdk';
import type { PickerResources } from './region-picker-images.ts';
import { setPlannerCatalogText } from './runtime-catalog-source.ts';
import './jost.css';
import './region-picker.css';

type PreparedCatalog = Pick<sdk.ConnectNixieExtensionOptions, 'port' | 'identity'> & { catalogText?: string };
const prepare = (sdk as typeof sdk & {
    prepareNixieExtensionCatalog?: (id: string) => Promise<PreparedCatalog>;
}).prepareNixieExtensionCatalog;
const prepared = await prepare?.('foxhole.catalog');
setPlannerCatalogText(prepared?.catalogText);
try {
    const { sceneV2, openFoxholeRegionPicker } = await import('./runtime-systems.ts');
    let resources: PickerResources | undefined;
    const connection: sdk.NixieExtensionConnection & { resources?: PickerResources } = await sdk.connectNixieExtension({
        port: prepared?.port, identity: prepared?.identity, sceneV2,
        dialogs: { regions: (input, context) => openFoxholeRegionPicker(input, context, resources) },
    });
    resources = connection.resources;
    window.addEventListener('pagehide', () => connection.dispose(), { once: true });
} catch (error) {
    prepared?.port?.close?.();
    throw error;
}
