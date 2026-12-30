export interface SearchableMaterialPreset {
  id: string;
  label?: string;
  name?: string;
  category: string;
  description?: string;
  tags?: readonly string[];
}

/** UI and MCP use the same case-insensitive, whitespace-separated search. */
export function filterMaterialPresets<T extends SearchableMaterialPreset>(
  presets: readonly T[],
  category?: string,
  search = '',
): T[] {
  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return presets.filter((preset) => {
    if (category && preset.category !== category) {
      return false;
    }
    if (!terms.length) {
      return true;
    }
    const text = [
      preset.id,
      preset.label,
      preset.name,
      preset.category,
      preset.description,
      ...(preset.tags ?? []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
