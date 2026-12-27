// Frozen migration input, derived from the generated LEGACY_PLAN_SOCKET_ID_MAP
// at 3d0ed7db and a777a4a2. Include only LEGACY_PLAN_BUILDING_KEY_MAP keys
// whose [0, 1] changed from [FrontSocket, BackSocket] to [BackSocket, FrontSocket].
// Product aliases alone are insufficient (e.g. pipeline_underground was already correct).
export const REVERSED_LEGACY_CAP_KEYS = [
    'barbedwirespline',
    'catwalk_bridge',
    'fieldbridge',
    'fieldpier',
    'provisional_road',
    'rail_large_crane',
    'sandbaghalfspline_sandbagfullspline',
    'trenchconnectorbuildsite',
    'trenchconnectort1',
    'trenchconnectort2',
    'trenchconnectort3',
    'wallsplinet1',
    'wallsplinet1_wallsplinet2',
    'wallsplinet1_wallsplinet3',
] as const;
