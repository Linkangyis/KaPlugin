/** Keep ordinary MCP queries useful without sending whole embedded artwork files. */
export function summarizeMcpResult(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(summarizeMcpResult);
  }
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(source)) {
      if (key === '_mcpImage') {
        output[key] = item;
        continue;
      }
      if (key === 'dataUrl' && typeof item === 'string' && item.startsWith('data:')) {
        output.embeddedResource = {
          omitted: true,
          approximateBytes: Math.floor((item.length - item.indexOf(',') - 1) * 0.75),
        };
        continue;
      }
      output[key] = summarizeMcpResult(item);
    }
    return output;
  }
  return value;
}
