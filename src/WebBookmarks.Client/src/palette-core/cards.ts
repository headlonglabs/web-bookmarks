function parseIds(value: string): number[] {
    const ids = value.split(',').map(Number);
    if (!/^\d+(,\d+)*$/.test(value) || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
        throw new Error('The cards page requires a valid list of bookmark IDs.');
    }
    return ids;
}

export function buildCardsUrl(appUrl: string, ids: number[], query = ''): string {
    const url = new URL('/cards', appUrl);
    const params = new URLSearchParams({ ids: parseIds(ids.join(',')).join(',') });
    if (query) params.set('query', query);
    url.hash = params.toString();
    return url.href;
}

export function parseCardsSelection(hash: string): { ids: number[]; query: string } {
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    return { ids: parseIds(params.get('ids') ?? ''), query: params.get('query') ?? '' };
}
