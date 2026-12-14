const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
    let x = 1;
    for (let i = 0; i < 255; i += 1) {
        GF_EXP[i] = x;
        GF_LOG[x] = i;
        x <<= 1;
        if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i += 1) {
        GF_EXP[i] = GF_EXP[i - 255];
    }
}

function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecCount) {
    let poly = [1];
    for (let i = 0; i < ecCount; i += 1) {
        const next = new Array(poly.length + 1).fill(0);
        for (let j = 0; j < poly.length; j += 1) {
            next[j] ^= poly[j];
            next[j + 1] ^= gfMul(poly[j], GF_EXP[i]);
        }
        poly = next;
    }
    return poly;
}

function rsRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const work = [...data, ...new Array(ecCount).fill(0)];
    for (let i = 0; i < data.length; i += 1) {
        const factor = work[i];
        if (factor !== 0) {
            for (let j = 0; j < gen.length; j += 1) {
                work[i + j] ^= gfMul(gen[j], factor);
            }
        }
    }
    return work.slice(data.length);
}

const VERSIONS = [
    null,
    { dataWords: 19, ecPerBlock: 7, blocks: 1, align: [] },
    { dataWords: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
    { dataWords: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
    { dataWords: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
    { dataWords: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
    { dataWords: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] },
    { dataWords: 156, ecPerBlock: 20, blocks: 2, align: [6, 22, 38] },
    { dataWords: 194, ecPerBlock: 24, blocks: 2, align: [6, 24, 42] },
];

function encodeBytes(text) {
    const bytes = new TextEncoder().encode(String(text));
    const version = VERSIONS.findIndex((spec) => spec && 12 + bytes.length * 8 <= spec.dataWords * 8);
    if (version === -1) {
        throw new RangeError(`QR payload too long (${bytes.length} bytes; max 192 bytes)`);
    }

    const spec = VERSIONS[version];
    const bits = [];
    const pushBits = (val, len) => {
        for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);

    const maxBits = spec.dataWords * 8;
    pushBits(0, Math.min(4, maxBits - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
        let byte = 0;
        for (let b = 0; b < 8; b += 1) byte = (byte << 1) | bits[i + b];
        codewords.push(byte);
    }
    const padBytes = [0xec, 0x11];
    for (let p = 0; codewords.length < spec.dataWords; p += 1) {
        codewords.push(padBytes[p % 2]);
    }

    const blockSize = spec.dataWords / spec.blocks;
    const dataBlocks = [];
    const ecBlocks = [];
    for (let b = 0; b < spec.blocks; b += 1) {
        const slice = codewords.slice(b * blockSize, (b + 1) * blockSize);
        dataBlocks.push(slice);
        ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
    }

    const interleaved = [];
    for (let i = 0; i < blockSize; i += 1) {
        for (let b = 0; b < spec.blocks; b += 1) interleaved.push(dataBlocks[b][i]);
    }
    for (let i = 0; i < spec.ecPerBlock; i += 1) {
        for (let b = 0; b < spec.blocks; b += 1) interleaved.push(ecBlocks[b][i]);
    }

    return { version, codewords: interleaved };
}

function formatBits(mask) {
    const data = (0b01 << 3) | mask;
    let rem = data << 10;
    for (let i = 14; i >= 10; i -= 1) {
        if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
}

function versionBits(version) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i -= 1) {
        if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
    }
    return (version << 12) | rem;
}

function buildBaseMatrix(version) {
    const size = 17 + version * 4;
    const grid = Array.from({ length: size }, () => new Uint8Array(size));
    const fixed = Array.from({ length: size }, () => new Uint8Array(size));

    const setFixed = (r, c, dark) => {
        if (r >= 0 && r < size && c >= 0 && c < size) {
            grid[r][c] = dark ? 1 : 0;
            fixed[r][c] = 1;
        }
    };

    const drawFinder = (r0, c0) => {
        for (let dr = -1; dr <= 7; dr += 1) {
            for (let dc = -1; dc <= 7; dc += 1) {
                const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
                const dark =
                    inBox &&
                    (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
                setFixed(r0 + dr, c0 + dc, dark);
            }
        }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i += 1) {
        const dark = i % 2 === 0;
        if (!fixed[6][i]) setFixed(6, i, dark);
        if (!fixed[i][6]) setFixed(i, 6, dark);
    }

    for (const r0 of VERSIONS[version].align) {
        for (const c0 of VERSIONS[version].align) {
            const overlaps =
                (r0 <= 8 && c0 <= 8) || (r0 <= 8 && c0 >= size - 9) || (r0 >= size - 9 && c0 <= 8);
            if (overlaps) continue;
            for (let dr = -2; dr <= 2; dr += 1) {
                for (let dc = -2; dc <= 2; dc += 1) {
                    setFixed(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
                }
            }
        }
    }

    setFixed(4 * version + 9, 8, true);

    for (let i = 0; i <= 8; i += 1) {
        if (i !== 6) {
            fixed[8][i] = 1;
            fixed[i][8] = 1;
        }
    }
    for (let i = 0; i < 8; i += 1) fixed[8][size - 1 - i] = 1;
    for (let i = 0; i < 7; i += 1) fixed[size - 1 - i][8] = 1;

    if (version >= 7) {
        const vBits = versionBits(version);
        for (let i = 0; i < 18; i += 1) {
            const dark = Boolean((vBits >>> i) & 1);
            const a = Math.floor(i / 3);
            const b = size - 11 + (i % 3);
            setFixed(a, b, dark);
            setFixed(b, a, dark);
        }
    }

    return { size, grid, fixed };
}

const MASK_FNS = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function applyFormat(grid, size, mask) {
    const fmt = formatBits(mask);
    const c1 = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    const c2 = [
        [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
        [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1],
    ];
    for (let i = 0; i < 15; i += 1) {
        const bit = (fmt >>> (14 - i)) & 1;
        grid[c1[i][0]][c1[i][1]] = bit;
        grid[c2[i][0]][c2[i][1]] = bit;
    }
}

function penalty(grid, size) {
    let score = 0;
    for (let r = 0; r < size; r += 1) {
        let run = 1;
        for (let c = 1; c < size; c += 1) {
            if (grid[r][c] === grid[r][c - 1]) run += 1;
            else {
                if (run >= 5) score += run - 2;
                run = 1;
            }
        }
        if (run >= 5) score += run - 2;
    }
    for (let c = 0; c < size; c += 1) {
        let run = 1;
        for (let r = 1; r < size; r += 1) {
            if (grid[r][c] === grid[r - 1][c]) run += 1;
            else {
                if (run >= 5) score += run - 2;
                run = 1;
            }
        }
        if (run >= 5) score += run - 2;
    }
    for (let r = 0; r < size - 1; r += 1) {
        for (let c = 0; c < size - 1; c += 1) {
            const sum = grid[r][c] + grid[r][c + 1] + grid[r + 1][c] + grid[r + 1][c + 1];
            if (sum === 0 || sum === 4) score += 3;
        }
    }
    return score;
}

export function encodeQrMatrix(text) {
    const { version, codewords } = encodeBytes(text);
    const { size, grid, fixed } = buildBaseMatrix(version);

    let bitIndex = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let col = size - 1; col >= 1; col -= 2) {
        if (col === 6) col -= 1;
        for (let step = 0; step < size; step += 1) {
            const row = upward ? size - 1 - step : step;
            for (const c of [col, col - 1]) {
                if (fixed[row][c]) continue;
                let bit = 0;
                if (bitIndex < totalBits) {
                    bit = (codewords[bitIndex >>> 3] >>> (7 - (bitIndex & 7))) & 1;
                    bitIndex += 1;
                }
                grid[row][c] = bit;
            }
        }
        upward = !upward;
    }

    let bestGrid = null;
    let bestScore = Infinity;

    for (let mask = 0; mask < 8; mask += 1) {
        const candidate = grid.map((row) => row.slice());
        for (let r = 0; r < size; r += 1) {
            for (let c = 0; c < size; c += 1) {
                if (!fixed[r][c] && MASK_FNS[mask](r, c)) candidate[r][c] ^= 1;
            }
        }
        applyFormat(candidate, size, mask);
        const s = penalty(candidate, size);
        if (s < bestScore) {
            bestScore = s;
            bestGrid = candidate;
        }
    }

    return bestGrid;
}

export function createQrSvg(text, { pixelSize = 4, quietZone = 4, label = 'Ticket QR code' } = {}) {
    const matrix = encodeQrMatrix(text);
    const dim = matrix.length + quietZone * 2;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${dim} ${dim}`);
    svg.setAttribute('width', String(dim * pixelSize));
    svg.setAttribute('height', String(dim * pixelSize));
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);

    const bg = document.createElementNS(ns, 'rect');
    bg.setAttribute('width', String(dim));
    bg.setAttribute('height', String(dim));
    bg.setAttribute('fill', '#ffffff');
    svg.appendChild(bg);

    let d = '';
    for (let r = 0; r < matrix.length; r += 1) {
        for (let c = 0; c < matrix.length; c += 1) {
            if (matrix[r][c]) {
                d += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
            }
        }
    }
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#000000');
    svg.appendChild(path);
    return svg;
}