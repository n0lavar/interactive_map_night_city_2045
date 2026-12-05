import sharp from 'sharp';

export async function recolorDistricts(artwork, outlines, codes, colors, exclusions) {
  const districts = Object.entries(outlines).flatMap(([name, { outline }]) => {
    const { securityCode } = codes[name];
    return securityCode === null ? [] : [{ outline, color: colors[securityCode] }];
  });
  if (districts.length === 0) return artwork.clone();
  const points = districts.flatMap(({ outline }) => outline);
  const left = Math.floor(Math.min(...points.map(([x]) => x)));
  const top = Math.floor(Math.min(...points.map(([, y]) => y)));
  const right = Math.ceil(Math.max(...points.map(([x]) => x)));
  const bottom = Math.ceil(Math.max(...points.map(([, y]) => y)));
  const width = right - left + 1;
  const height = bottom - top + 1;
  const viewBox = `${left} ${top} ${width} ${height}`;
  const excludedPaths = Object.values(exclusions)
    .map((ring) => `M${ring.join(' L')} Z`).join(' ');
  const polygons = districts.map(({ outline, color }) =>
    `<polygon points="${outline.join(' ')}" fill="${color}"/>`,
  ).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}">
    <clipPath id="terrain">
      <path clip-rule="evenodd" d="M${left},${top} H${right + 1} V${bottom + 1} H${left} Z ${excludedPaths}"/>
    </clipPath>
    <g clip-path="url(#terrain)">${polygons}</g>
  </svg>`;
  const mask = await sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer();
  const { data, info } = await artwork.clone().toColourspace('srgb').removeAlpha()
    .raw().toBuffer({ resolveWithObject: true });

  // The land background (#161621) blends into a lighter blue-gray backdrop
  // (#202434) beside some roads. Match that ramp and leave the road ink intact.
  for (let row = 0; row < height; row++) {
    let pixel = ((top + row) * info.width + left) * 3;
    let sample = row * width * 4;
    for (let col = 0; col < width; col++, pixel += 3, sample += 4) {
      const alpha = mask[sample + 3];
      if (alpha === 0) continue;
      const blue = data[pixel + 2];
      const roadBackdrop = Math.max(0, Math.min(1, (blue - 33) / 19));
      const distance = Math.max(
        Math.abs(data[pixel] - (22 + 10 * roadBackdrop)),
        Math.abs(data[pixel + 1] - (22 + 14 * roadBackdrop)),
        Math.abs(blue - (33 + 19 * roadBackdrop)),
      );
      if (distance >= 8) continue;
      const strength = 0.68 * alpha / 255 * Math.min(1, (8 - distance) / 5);
      for (let channel = 0; channel < 3; channel++) {
        const original = data[pixel + channel];
        data[pixel + channel] = Math.round(original + (mask[sample + channel] - original) * strength);
      }
    }
  }

  return sharp(data, { raw: info });
}
