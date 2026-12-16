/** Loads a template as a CommonJS module of other lines, with an inline source map to the lines of the template. */
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** A number of a source map (Base64 VLQ). */
const vlq = number => {
  let rest = number < 0 ? (-number << 1) | 1 : number << 1;
  let encoded = '';
  do {
    const digit = rest & 31;
    rest >>>= 5;
    encoded += DIGITS[rest ? digit | 32 : digit];
  } while (rest);
  return encoded;
};

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith('.tpl')) return nextLoad(url, context);
    const template = readFileSync(fileURLToPath(url), 'utf8');
    const lines = template.trimEnd().split('\n');
    const code = lines.map(line => (line.startsWith('%') ? line.slice(2) : `out.push(${JSON.stringify(line)});`));
    code[0] = `module.exports = function greeting({ formal, loud }) { const out = []; ${code[0]}`;
    code[code.length - 1] += ' return out.join(" "); };';
    // Each line from its start to its end, after two lines of the module alone.
    const mappings = lines.map(
      (line, index) => `AA${vlq(index && 1)}${vlq(index && -lines[index - 1].length)},${vlq(code[index].length)}AA${vlq(line.length)}`,
    );
    const map = { version: 3, sources: [url], sourcesContent: [template], names: [], mappings: `;;${mappings.join(';')}` };
    const inline = Buffer.from(JSON.stringify(map)).toString('base64');
    return {
      format: 'commonjs',
      source: `'use strict';\n\n${code.join('\n')}\n//# sourceMappingURL=data:application/json;base64,${inline}\n`,
      shortCircuit: true,
    };
  },
});
