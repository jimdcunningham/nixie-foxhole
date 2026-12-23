import { defineEventHandler } from 'h3';
import { fetchDevelopmentPlayback, assertFoxholePlaybackApiEnabled, isFoxholeRealtimeLocalEnabled } from '#foxhole-server/utils/service-config.ts';
import { listFoxholePlaybackShards } from '#foxhole-server/utils/playback.ts';

export default defineEventHandler(async event => {
    assertFoxholePlaybackApiEnabled();
    if (import.meta.dev && !isFoxholeRealtimeLocalEnabled()) {
        return fetchDevelopmentPlayback(event, 'shards');
    }
    const shards = await listFoxholePlaybackShards();
    return {
        shards,
    };
});
