import assert from 'node:assert/strict';
import { projectNixieInspectorSubjectV1 } from '@nixiejs/extension-sdk/scene-v2';
import type { NixieSceneV2ComponentHost } from '../../../../nixie/desktop-extensions/scene-v2-component-host.ts';
import { inspectFoxholeSceneV2Structure } from '../../../../../extensions/foxhole-planner/src/scene-v2-inspector.ts';

export function blueprintAppearancePatch(result: ReturnType<typeof inspectFoxholeSceneV2Structure>) {
    const action = result.layout?.actions?.find(entry => entry.id === 'toggle-blueprint');
    assert.equal(action?.label, 'Blueprint');
    const patch = action?.patches?.find(entry => entry.componentId === 'appearance');
    assert.ok(patch?.set, 'the SDK must supply the Blueprint appearance patch');
    return patch.set;
}

export function applyFoxholeAppearanceChoice(
    host: NixieSceneV2ComponentHost,
    entityId: string,
    provider: Parameters<typeof projectNixieInspectorSubjectV1>[2],
    label: string,
) {
    const ownerId = 'nixie.foxhole-planner';
    const subject = host.readEntity(entityId);
    const request = projectNixieInspectorSubjectV1(subject, ownerId, provider);
    const result = inspectFoxholeSceneV2Structure(request);
    const appearance = result.components.find(entry => entry.componentId === 'appearance');
    const value = label === 'Blueprint' ? blueprintAppearancePatch(result)
        : appearance?.fields.find(field => field.path.length === 0)?.choices?.options.find(option => option.label === label)?.value;
    assert.ok(value && typeof value === 'object' && !Array.isArray(value), label);
    return host.applyEditorComponentPatch({ entityId, ownerId, componentId: 'appearance', set: value, createIfMissing: true });
}
