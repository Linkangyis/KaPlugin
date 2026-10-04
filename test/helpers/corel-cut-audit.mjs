// Copied from user-supplied ccx-writer-ts 0.2.0, 2026-10-04.
// AGPL-3.0-or-later; full LICENSE/NOTICE: src/vendor/ccx-writer/.
// Independent SVG / CMX32 geometry audit. Deliberately imports no converter code.
// Supported source subset: untransformed M/L/H/V/Z paths and circles, as in CUT.svg.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {DOMParser} from '@xmldom/xmldom';

const sourceFile = path.resolve(process.argv[2] || 'C:/Users/Aa196/Downloads/CUT.svg');
const outputFile = path.resolve(process.argv[3] || 'outputs/CUT.cdr');
const reportFile = path.resolve(process.argv[4] || 'outputs/CUT.audit.json');
const requirePreserved = process.argv.includes('--require-preserved');
const sourceBytes = fs.readFileSync(sourceFile), outputBytes = fs.readFileSync(outputFile);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function chunks(bytes, from = 0, to = bytes.length) {
  const result = [];
  for (let i = from; i < to;) {
    assert(i + 8 <= to, 'truncated RIFF chunk header');
    const id = bytes.toString('ascii', i, i + 4), size = bytes.readUInt32LE(i + 4);
    assert(i + 8 + size <= to, `truncated ${id} chunk`);
    const data = bytes.subarray(i + 8, i + 8 + size);
    if (id === 'pack') {
      assert.equal(data.toString('ascii', 4, 8), 'CPng');
      const inner = inflateSync(data.subarray(12));
      assert.equal(inner.length, data.readUInt32LE(0));
      result.push(...chunks(inner));
    } else if (id === 'LIST') result.push(...chunks(data, 4));
    else result.push({id, data});
    i += 8 + size + (size & 1);
  }
  return result;
}
function tags(data, start = 0) {
  const values = new Map(); let i = start;
  while (i < data.length && data[i] !== 255) {
    assert(i + 3 <= data.length, 'truncated CMX tag');
    const id = data[i], length = data.readUInt16LE(i + 1);
    assert(length >= 3 && i + length <= data.length, 'invalid CMX tag size');
    assert(!values.has(id), 'duplicate CMX tag');
    values.set(id, data.subarray(i + 3, i + length)); i += length;
  }
  assert.equal(data[i], 255, 'missing CMX tag terminator');
  return {values, next: i + 1};
}
function resourceRecords(data) {
  const count = data.readUInt16LE(0), records = []; let i = 2;
  for (let n = 0; n < count; n++) { const parsed = tags(data, i); records.push(parsed.values); i = parsed.next; }
  assert.equal(i, data.length); return records;
}
function readWords(data) { return Array.from({length: data.length / 2}, (_, i) => data.readUInt16LE(i * 2)); }
function readBBox(data, offset = 0) { return Array.from({length: 4}, (_, i) => data.readInt32LE(offset + 4 * i)); }

assert.equal(outputBytes.toString('ascii', 0, 4), 'RIFF');
assert.equal(outputBytes.readUInt32LE(4) + 8, outputBytes.length);
const container = outputBytes.toString('ascii', 8, 12);
assert(['CMX1', 'CDRX'].includes(container));
const sections = new Map(chunks(outputBytes, 12).map(chunk => [chunk.id, chunk.data]));
const cont = sections.get('cont');
assert.equal(cont.toString('ascii', 52, 53), '4', 'audit requires CMX32');
assert.equal(cont.readUInt16LE(62), 35, 'CMX32 millimetre unit');
const fileFactor = cont.readDoubleLE(64);
assert.equal(fileFactor, 1e-7);
const colors = resourceRecords(sections.get('rclr')).map(record => {
  assert.equal(record.get(1)[0], 5, 'RGB required for this source');
  return `#${record.get(2).toString('hex')}`;
});
const outlines = resourceRecords(sections.get('rotl')).map(record => readWords(record.get(1)));
const pens = resourceRecords(sections.get('rpen')).map(record => record.get(1).readInt32LE(0) / 10000);
const lineStyles = resourceRecords(sections.get('rott')).map(record => [...record.get(1)]);
const dashes = resourceRecords(sections.get('rdot')).map(record => readWords(record.get(1)).slice(1));
const decoded = [], codes = [], pageData = sections.get('page');
let pageBounds, paperDimensions;
const cmxBounds = readBBox(cont, 96);
for (let i = 0; i < pageData.length;) {
  const head = pageData.readUInt16LE(i), extended = head === 65535;
  const size = extended ? pageData.readInt32LE(i + 2) : head;
  assert(size >= 4 && i + size <= pageData.length);
  const code = pageData.readUInt16LE(i + (extended ? 6 : 2)); codes.push(code);
  if (code === 9) {
    const pageTags = tags(pageData.subarray(i + (extended ? 8 : 4), i + size)).values;
    pageBounds = readBBox(pageTags.get(1), 6);
    if (pageTags.has(4)) {
      const paper = pageTags.get(4);
      assert.equal(paper.length, 8, 'BeginPage paper specification must contain width and height');
      paperDimensions = [paper.readInt32LE(0), paper.readInt32LE(4)];
      assert(paperDimensions.every(value => value > 0), 'paper dimensions must be positive');
    }
  }
  if (code === 67 || code === 66) {
    const tagged = tags(pageData.subarray(i + (extended ? 8 : 4), i + size)).values;
    const rendering = tagged.get(1), flags = rendering[0];
    assert.equal(flags, 2, 'source has only strokes, no fills');
    assert.equal(rendering[1], 1); assert.equal(rendering.readUInt16LE(2), 5);
    const outline = outlines[rendering.readUInt16LE(4) - 1];
    const geometry = tagged.get(2);
    const common = {color: colors[outline[2] - 1], widthMm: pens[outline[4] - 1],
      lineStyle: lineStyles[outline[0] - 1], dashes: dashes[outline[5] - 1]};
    if (code === 67) {
      const count = geometry.readUInt16LE(0); assert.equal(geometry.length, 2 + count * 9);
      const points = Array.from({length: count}, (_, n) => [geometry.readInt32LE(2 + n * 8), geometry.readInt32LE(6 + n * 8)]);
      const nodes = [...geometry.subarray(2 + count * 8)];
      decoded.push({...common, kind: 'polycurve', points, nodes, bounds: readBBox(tagged.get(3))});
    } else {
      // Primary schema: libcdr CMXParser::readEllipse, CommonParser::readAngle.
      assert.equal(geometry.length, 29, 'CMX32 native ellipse specification length');
      const [cx, cy, diameterX, diameterY, start, end, rotation] = Array.from({length: 7}, (_, n) => geometry.readInt32LE(n * 4));
      assert(diameterX > 0 && diameterY > 0); assert.equal(start, end, 'source circle must be a complete native ellipse');
      assert.equal(geometry[28], 0, 'full circle is not a pie slice');
      const radians = rotation / 1000000 * Math.PI / 180, rx = diameterX / 2, ry = diameterY / 2;
      const extentX = Math.hypot(rx * Math.cos(radians), ry * Math.sin(radians));
      const extentY = Math.hypot(rx * Math.sin(radians), ry * Math.cos(radians));
      decoded.push({...common, kind: 'ellipse', center: [cx, cy], radii: [rx, ry], rotation: rotation / 1000000,
        bounds: [cx - extentX, cy + extentY, cx + extentX, cy - extentY]});
    }
  }
  i += size;
}

const xml = new DOMParser().parseFromString(sourceBytes.toString('utf8'), 'image/svg+xml');
const root = xml.documentElement;
assert.equal(root.localName, 'svg');
const mmLength = s => { assert(/^[-+.\d]+mm$/.test(s), 'source page must use explicit millimetres'); return Number(s.slice(0, -2)); };
const pageWidth = mmLength(root.getAttribute('width')), pageHeight = mmLength(root.getAttribute('height'));
assert.deepEqual(root.getAttribute('viewBox').split(/[\s,]+/).map(Number), [0, 0, pageWidth, pageHeight], 'one source user unit must be one millimetre');
assert(pageBounds, 'BeginPage specification is required');
// Tag 1 and cont.bbox describe artwork. Actual paper dimensions are tag 4.
const expectedPaperDimensions = [pageWidth * 10000, pageHeight * 10000];
const pageSizeStored = !!paperDimensions && paperDimensions.every((value, index) => Math.abs(value - expectedPaperDimensions[index]) <= 0.000001);
if (requirePreserved) assert(pageSizeStored, 'source page dimensions must be preserved in BeginPage paper tag 4');

function sourcePath(d) {
  const tokens = d.match(/[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[Ee][-+]?\d+)?/g) || [];
  const paths = []; let current = null, p = [0, 0], command = '', i = 0;
  const finish = () => { if (current) paths.push(current); current = null; };
  while (i < tokens.length) {
    if (/^[A-Za-z]$/.test(tokens[i])) command = tokens[i++];
    const relative = command === command.toLowerCase(), upper = command.toUpperCase();
    assert(['M', 'L', 'H', 'V', 'Z'].includes(upper), `unsupported source command ${command}`);
    if (upper === 'Z') {
      assert(current); current.closed = true;
      if (p[0] !== current.points[0][0] || p[1] !== current.points[0][1]) current.points.push([...current.points[0]]);
      p = [...current.points[0]]; finish(); command = ''; continue;
    }
    let q;
    if (upper === 'H') q = [Number(tokens[i++]) + (relative ? p[0] : 0), p[1]];
    else if (upper === 'V') q = [p[0], Number(tokens[i++]) + (relative ? p[1] : 0)];
    else q = [Number(tokens[i++]) + (relative ? p[0] : 0), Number(tokens[i++]) + (relative ? p[1] : 0)];
    assert(q.every(Number.isFinite));
    if (upper === 'M') { finish(); current = {points: [q], closed: false}; command = relative ? 'l' : 'L'; }
    else { assert(current); current.points.push(q); }
    p = q;
  }
  finish(); return paths;
}
const source = [];
function visit(element, inherited = {}) {
  assert(!element.hasAttribute('transform'), 'source transforms are outside this independent audit subset');
  const attrs = {...inherited};
  for (const name of ['fill', 'stroke', 'stroke-width', 'fill-rule']) if (element.hasAttribute(name)) attrs[name] = element.getAttribute(name);
  if (element.localName === 'path' || element.localName === 'circle') {
    assert.equal(attrs.fill, 'none');
    let color = attrs.stroke.toLowerCase(); if (color.length === 4) color = '#' + color.slice(1).split('').map(ch => ch + ch).join('');
    const item = {kind: element.localName, color, widthMm: Number(attrs['stroke-width']), id: element.getAttribute('data-part-id') || null};
    if (item.kind === 'path') item.paths = sourcePath(element.getAttribute('d'));
    else { item.center = [Number(element.getAttribute('cx')), Number(element.getAttribute('cy'))]; item.radius = Number(element.getAttribute('r')); }
    source.push(item);
  }
  for (let child = element.firstChild; child; child = child.nextSibling) if (child.nodeType === 1) visit(child, attrs);
}
visit(root);
assert.equal(decoded.length, source.length, 'every SVG shape must produce exactly one polycurve or native ellipse');
const toSourceMm = ([x, y]) => [x / 10000 + pageWidth / 2, pageHeight / 2 - y / 10000];
const error = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
const objectReports = []; let maxLineError = 0, maxControlError = 0, maxNativeCircleParameterError = 0, maxCircleRadialError = 0, subpaths = 0, closedSubpaths = 0, holes = 0;
let allSourceGeometryExactlyRepresented = true;
const sourceBounds = [Infinity, Infinity, -Infinity, -Infinity];
const addBound = ([x, y]) => { sourceBounds[0] = Math.min(sourceBounds[0], x); sourceBounds[1] = Math.min(sourceBounds[1], y); sourceBounds[2] = Math.max(sourceBounds[2], x); sourceBounds[3] = Math.max(sourceBounds[3], y); };
const cubic = (a, b, c, d, t) => { const u = 1 - t; return [0, 1].map(k => u*u*u*a[k] + 3*u*u*t*b[k] + 3*u*t*t*c[k] + t*t*t*d[k]); };
for (let index = 0; index < source.length; index++) {
  const expected = source[index], actual = decoded[index], points = (actual.points || []).map(toSourceMm);
  assert.equal(actual.color, expected.color, `shape ${index + 1} stroke colour`);
  assert.equal(actual.widthMm, expected.widthMm, `shape ${index + 1} physical stroke width`);
  assert.deepEqual(actual.lineStyle, [2, 0], 'solid, butt-cap, miter-join stroke');
  assert.deepEqual(actual.dashes, []);
  let expectedPoints = [], expectedNodes = [], objectError = 0, radialError = 0;
  if (expected.kind === 'path') {
    assert.equal(actual.kind, 'polycurve', 'source path must retain its path segments');
    for (const part of expected.paths) {
      subpaths++; if (part.closed) closedSubpaths++;
      for (let n = 0; n < part.points.length; n++) {
        expectedPoints.push(part.points[n]); addBound(part.points[n]);
        expectedNodes.push(n === 0 ? (part.closed ? 12 : 4) : (part.closed && n === part.points.length - 1 ? 76 : 68));
      }
    }
    holes += expected.paths.filter(part => part.closed).length > 1 ? expected.paths.filter(part => part.closed).length - 1 : 0;
  } else {
    subpaths++; closedSubpaths++;
    const [cx, cy] = expected.center, r = expected.radius, k = 0.552191307086614;
    if (actual.kind === 'ellipse') {
      const actualCenter = toSourceMm(actual.center), actualRadii = actual.radii.map(value => value / 10000);
      const centerError = error(actualCenter, expected.center), radiusError = Math.max(...actualRadii.map(value => Math.abs(value - r)));
      objectError = Math.max(centerError, radiusError);
      radialError = Math.hypot(actualCenter[0] - cx, actualCenter[1] - cy) + radiusError;
      maxNativeCircleParameterError = Math.max(maxNativeCircleParameterError, objectError);
      maxCircleRadialError = Math.max(maxCircleRadialError, radialError);
      expectedPoints = [[cx-r, cy-r], [cx+r, cy+r]];
    } else {
    // Independent quarter-circle construction from the declared source centre/radius.
    expectedPoints = [[cx+r,cy],[cx+r,cy+r*k],[cx+r*k,cy+r],[cx,cy+r],
      [cx-r*k,cy+r],[cx-r,cy+r*k],[cx-r,cy],[cx-r,cy-r*k],[cx-r*k,cy-r],[cx,cy-r],
      [cx+r*k,cy-r],[cx+r,cy-r*k],[cx+r,cy]];
    expectedNodes = [12, 192, 192, 132, 192, 192, 132, 192, 192, 132, 192, 192, 140];
    addBound([cx-r,cy-r]); addBound([cx+r,cy+r]);
    assert.equal(points.length, expectedPoints.length, `shape ${index + 1} circle control point count`);
    for (let s = 0; s < 4; s++) for (let j = 0; j <= 10000; j++) {
      const p = cubic(...points.slice(s * 3, s * 3 + 4), j / 10000);
      radialError = Math.max(radialError, Math.abs(Math.hypot(p[0] - cx, p[1] - cy) - r));
    }
    maxCircleRadialError = Math.max(maxCircleRadialError, radialError);
    }
    addBound([cx-r,cy-r]); addBound([cx+r,cy+r]);
  }
  if (actual.kind === 'polycurve') {
    assert.equal(points.length, expectedPoints.length, `shape ${index + 1} point count`);
    assert.deepEqual(actual.nodes, expectedNodes, `shape ${index + 1} segment types and closure`);
    for (let n = 0; n < points.length; n++) objectError = Math.max(objectError, error(points[n], expectedPoints[n]));
  }
  // Test equality in the encoded integer coordinate system, independently of binary64
  // noise from converting 17.8 mm into a JS Number and back to page coordinates.
  const onGrid = value => Math.abs(value - Math.round(value)) < 1e-7;
  let sourceGeometryExactlyRepresented;
  if (expected.kind === 'path') {
    sourceGeometryExactlyRepresented = expectedPoints.every((point, n) => {
      const x = point[0] * 10000 - pageWidth * 5000, y = pageHeight * 5000 - point[1] * 10000;
      return onGrid(x) && onGrid(y) && actual.points[n][0] === Math.round(x) && actual.points[n][1] === Math.round(y);
    });
  } else if (actual.kind === 'ellipse') {
    const values = [expected.center[0] * 10000 - pageWidth * 5000, pageHeight * 5000 - expected.center[1] * 10000,
      expected.radius * 20000, expected.radius * 20000];
    const encoded = [...actual.center, ...actual.radii.map(value => value * 2)];
    sourceGeometryExactlyRepresented = values.every((value, n) => onGrid(value) && encoded[n] === Math.round(value));
  } else sourceGeometryExactlyRepresented = false;
  allSourceGeometryExactlyRepresented &&= sourceGeometryExactlyRepresented;
  assert(objectError <= 0.000050000001, `shape ${index + 1} exceeds 0.00005 mm coordinate quantization: ${objectError}`);
  if (expected.kind === 'path') maxLineError = Math.max(maxLineError, objectError);
  else if (actual.kind === 'polycurve') maxControlError = Math.max(maxControlError, objectError);
  const shapeBounds = [Math.min(...expectedPoints.map(p => p[0])), Math.min(...expectedPoints.map(p => p[1])),
    Math.max(...expectedPoints.map(p => p[0])), Math.max(...expectedPoints.map(p => p[1]))];
  const actualShapeBounds = [actual.bounds[0] / 10000 + pageWidth / 2, pageHeight / 2 - actual.bounds[1] / 10000,
    actual.bounds[2] / 10000 + pageWidth / 2, pageHeight / 2 - actual.bounds[3] / 10000];
  assert(actualShapeBounds.every((value, i) => Math.abs(value - shapeBounds[i]) <= 0.0001), `shape ${index + 1} physical bounds`);
  objectReports.push({index: index + 1, kind: expected.kind, partId: expected.id, subpaths: expected.paths?.length || 1,
    representation: actual.kind, points: points.length, strokeColor: actual.color, strokeWidthMm: actual.widthMm,
    sourceGeometryExactlyRepresented,
    sourceBoundsMm: shapeBounds, outputBoundsMm: actualShapeBounds,
    sizeMm: [shapeBounds[2] - shapeBounds[0], shapeBounds[3] - shapeBounds[1]],
    maxCoordinateErrorMm: objectError, ...(expected.kind === 'circle' ? {centerMm: expected.center, radiusMm: expected.radius,
      ...(actual.kind === 'ellipse' ? {nativeCenterMm: toSourceMm(actual.center), nativeRadiiMm: actual.radii.map(value => value / 10000), maximumRadialErrorMm: radialError}
        : {sampledMaxRadialErrorMm: radialError})} : {})});
}
const actualBounds = [cmxBounds[0] / 10000 + pageWidth / 2, pageHeight / 2 - cmxBounds[1] / 10000,
  cmxBounds[2] / 10000 + pageWidth / 2, pageHeight / 2 - cmxBounds[3] / 10000];
assert(actualBounds.every((value, i) => Math.abs(value - sourceBounds[i]) <= 0.0001), 'global physical bounds');
assert.deepEqual(pageBounds, cmxBounds, 'BeginPage artwork frame must match the header artwork bounds');
const approximatedCircleCount = decoded.filter((shape, index) => shape.kind === 'polycurve' && source[index].kind === 'circle').length;
const report = {
  passed: true, source: {path: sourceFile, sha256: sha256(sourceBytes), pageMm: [pageWidth, pageHeight],
    shapeCount: source.length, subpathCount: subpaths, closedSubpathCount: closedSubpaths,
    internalCutoutContourCount: holes, registrationCircleCount: source.filter(s => s.kind === 'circle').length,
    centerlineBoundsMm: sourceBounds, centerlineSizeMm: [sourceBounds[2]-sourceBounds[0], sourceBounds[3]-sourceBounds[1]]},
  output: {path: outputFile, sha256: sha256(outputBytes), container, bytes: outputBytes.length,
    coordinateBits: 32, coordinateStepMm: 0.0001, polycurveCount: decoded.filter(shape => shape.kind === 'polycurve').length,
    nativeEllipseCount: decoded.filter(shape => shape.kind === 'ellipse').length, instructionCount: codes.length,
    centerlineBoundsMm: actualBounds, strokeColors: colors, strokeWidthsMm: pens, pageSizeStored,
    pageMm: paperDimensions ? paperDimensions.map(value => value / 10000) : null,
    paperSpecificationTag: paperDimensions ? 4 : null,
    artworkFrameMm: [(pageBounds[2]-pageBounds[0])/10000, (pageBounds[1]-pageBounds[3])/10000],
    pageOriginRelativeToSourceMm: pageSizeStored ? [0, 0] : null},
  comparison: {everyPointCompared: true, everyNodeCompared: true, everyStrokeCompared: true,
    allSourceGeometryExactlyRepresented,
    maxLineCoordinateErrorMm: maxLineError, maxCircleControlCoordinateErrorMm: maxControlError,
    maxNativeCircleParameterErrorMm: maxNativeCircleParameterError,
    maxCircleRadialErrorMm: maxCircleRadialError,
    approximatedCircleCount,
    circleRepresentation: approximatedCircleCount ? 'Python-compatible four-cubic approximation; not an exact mathematical circle' : 'native ellipse',
    sampledMaxCircleRadialErrorMm: maxCircleRadialError,
    circleSamplesPerQuarter: decoded.some((shape, index) => shape.kind === 'polycurve' && source[index].kind === 'circle') ? 10001 : 0,
    maximumCoordinateRoundingMm: 0.00005,
    sourcePageSizePreservedAsMetadata: pageSizeStored},
  limitations: [...(pageSizeStored ? [] : [`The file does not store the SVG ${pageWidth}×${pageHeight} mm paper dimensions in BeginPage tag 4. Artwork bounds alone do not define the CorelDRAW paper size.`]),
    ...(approximatedCircleCount ? [`${approximatedCircleCount} SVG circles use the Python-compatible four-cubic approximation. Centres/radii/extents are retained, but the contour is not an exact mathematical circle. Maximum sampled radial difference: ${maxCircleRadialError.toFixed(9)} mm; this is separate from coordinate rounding.`] : []),
    'This audit decodes the file bytes independently; it does not open the output in CorelDRAW or certify that application’s import behaviour.'],
  objects: objectReports,
};
fs.mkdirSync(path.dirname(reportFile), {recursive: true}); fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
// Overlay is reconstructed exclusively from the decoded binary; it is not a CorelDRAW screenshot.
const sourcePaths = source.map(shape => {
  if (shape.kind === 'circle') return `<circle cx="${shape.center[0]}" cy="${shape.center[1]}" r="${shape.radius}"/>`;
  return `<path d="${shape.paths.map(part => 'M' + part.points.map(p => p.join(',')).join('L') + (part.closed ? 'Z' : '')).join(' ')}"/>`;
}).join('');
const binaryPaths = decoded.map(shape => {
  if (shape.kind === 'ellipse') {
    const center = toSourceMm(shape.center);
    return `<ellipse cx="${center[0]}" cy="${center[1]}" rx="${shape.radii[0]/10000}" ry="${shape.radii[1]/10000}" transform="rotate(${-shape.rotation} ${center[0]} ${center[1]})" stroke="${shape.color}" stroke-width="${shape.widthMm}"/>`;
  }
  const points = shape.points.map(toSourceMm); let d = '';
  for (let i = 0; i < points.length;) {
    const type = shape.nodes[i] & 192;
    if (type === 0) { d += `M${points[i].join(',')}`; i++; }
    else if (type === 64) { d += `L${points[i].join(',')}${shape.nodes[i] & 8 ? 'Z' : ''}`; i++; }
    else { assert.equal(type, 192); d += `C${points.slice(i, i+3).map(p => p.join(',')).join(' ')}${shape.nodes[i+2] & 8 ? 'Z' : ''}`; i += 3; }
  }
  return `<path d="${d}" stroke="${shape.color}" stroke-width="${shape.widthMm}"/>`;
}).join('');
const overlayFile = reportFile.replace(/\.json$/i, '') + '.overlay.svg';
fs.writeFileSync(overlayFile, `<svg xmlns="http://www.w3.org/2000/svg" width="${pageWidth}mm" height="${pageHeight}mm" viewBox="0 0 ${pageWidth} ${pageHeight}"><title>Independent binary audit overlay; not a CorelDRAW rendering</title><desc>Blue outlines: source SVG. Red/dark outlines: paths decoded from CMX/CDRX. ${pageSizeStored ? 'BeginPage paper tag 4 matches the source SVG page dimensions.' : 'Page frame comes from the source SVG; its paper dimensions are not stored in the binary.'} ${approximatedCircleCount ? `Circles use cubic approximations; maximum sampled radial difference is ${maxCircleRadialError.toFixed(9)} mm.` : ''}</desc><rect width="${pageWidth}" height="${pageHeight}" fill="white"/><g fill="none" stroke="#299cc6" stroke-width=".45" opacity=".5">${sourcePaths}</g><g fill="none">${binaryPaths}</g><rect x=".1" y=".1" width="${pageWidth-.2}" height="${pageHeight-.2}" fill="none" stroke="#aab0b8" stroke-width=".1"/></svg>\n`);
console.log(JSON.stringify({passed: true, report: reportFile, shapes: source.length, subpaths,
  internalCutouts: holes, maxLineErrorMm: maxLineError, maxCircleRadialErrorMm: maxCircleRadialError,
  pageSizeStored}, null, 2));
