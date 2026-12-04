const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const message = document.getElementById("message");

let detectedHands = [];
let particles = [];
let strokes = [];
let currentStroke = null;
let poseLostFrames = 0;
let heartFrames = 0;
let lastMagicTime = 0;
let magicActive = false;

// Single-hand gesture state
let gestureCandidate = "";
let gestureCandidateFrames = 0;
let activeGesture = "";
let neutralGestureFrames = 0;
let lastGestureEffectTime = 0;

const W = () => window.innerWidth;
const H = () => window.innerHeight;

// ---------------- CANVAS ----------------
function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W() * dpr);
    canvas.height = Math.round(H() * dpr);
    canvas.style.width = W() + "px";
    canvas.style.height = H() + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    positionAllLabels();
}
window.addEventListener("resize", resizeCanvas);
resizeCanvas();

// ---------------- HELPERS ----------------
function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

function toPixels(points) {
    return points.map(p => ({ x: p.x * W(), y: p.y * H() }));
}

// ---------------- FINGER DRAWING ----------------
function isDrawingPose(hand) {
    return hand[8].y < hand[6].y &&
           hand[12].y > hand[10].y &&
           hand[16].y > hand[14].y &&
           hand[20].y > hand[18].y;
}

function recordDrawing() {
    const shouldDraw = detectedHands.length === 1 && isDrawingPose(detectedHands[0]);

    if (shouldDraw) {
        poseLostFrames = 0;
        const tip = detectedHands[0][8];
        const point = { x: tip.x, y: tip.y };

        if (!currentStroke) {
            currentStroke = [];
            strokes.push(currentStroke);
        }

        const last = currentStroke[currentStroke.length - 1];

        if (!last || Math.hypot(
            (point.x - last.x) * W(),
            (point.y - last.y) * H()
        ) > 2) {
            currentStroke.push(point);
        }

        if (currentStroke.length > 1600) currentStroke.shift();

        if (strokes.length > 20) {
            const oldStroke = strokes.shift();
            if (oldStroke.labelElement) oldStroke.labelElement.remove();
        }

        if (!magicActive) {
            message.textContent = "Draw a closed shape with your finger ✍️";
        }
        return;
    }

    if (currentStroke) {
        poseLostFrames++;
        if (poseLostFrames >= 5) finishStroke();
    }
}

// ---------------- PATH RESAMPLING ----------------
function resamplePath(points, count = 80) {
    if (!points || points.length < 2) return [];

    const cumulative = [0];
    let total = 0;

    for (let i = 1; i < points.length; i++) {
        total += distance(points[i - 1], points[i]);
        cumulative.push(total);
    }

    if (total < 0.001) return [];

    const result = [];
    let segment = 1;

    for (let i = 0; i < count; i++) {
        const target = total * i / count;

        while (
            segment < cumulative.length - 1 &&
            cumulative[segment] < target
        ) {
            segment++;
        }

        const segmentLength = cumulative[segment] - cumulative[segment - 1];

        const t = segmentLength === 0
            ? 0
            : (target - cumulative[segment - 1]) / segmentLength;

        const a = points[segment - 1];
        const b = points[segment];

        result.push({
            x: a.x + (b.x - a.x) * t,
            y: a.y + (b.y - a.y) * t
        });
    }

    return result;
}

function normalizePath(points) {
    if (!points || points.length === 0) return null;

    const minX = Math.min(...points.map(p => p.x));
    const maxX = Math.max(...points.map(p => p.x));
    const minY = Math.min(...points.map(p => p.y));
    const maxY = Math.max(...points.map(p => p.y));

    const width = maxX - minX;
    const height = maxY - minY;

    if (width < 0.001 || height < 0.001) return null;

    return points.map(p => ({
        x: (p.x - minX) / width,
        y: (p.y - minY) / height
    }));
}

// ---------------- TEMPLATE MATCHING ----------------
function comparePaths(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;

    const n = a.length;
    let best = Infinity;

    for (let reverse = 0; reverse < 2; reverse++) {
        for (let shift = 0; shift < n; shift++) {
            let total = 0;

            for (let i = 0; i < n; i++) {
                const j = reverse
                    ? (shift - i + 2 * n) % n
                    : (shift + i) % n;

                total += distance(a[i], b[j]);
            }

            best = Math.min(best, total / n);
        }
    }

    return best;
}

function makeHeartTemplate() {
    const points = [];

    for (let i = 0; i < 240; i++) {
        const t = 2 * Math.PI * i / 240;

        points.push({
            x: 16 * Math.pow(Math.sin(t), 3),
            y: -(13 * Math.cos(t) - 5 * Math.cos(2 * t)
                - 2 * Math.cos(3 * t) - Math.cos(4 * t))
        });
    }

    points.push(points[0]);
    return normalizePath(resamplePath(points, 64));
}

function makeStarTemplate() {
    const points = [];

    for (let i = 0; i < 10; i++) {
        const angle = -Math.PI / 2 + i * Math.PI / 5;
        const radius = i % 2 === 0 ? 1 : 0.42;

        points.push({
            x: 0.5 + Math.cos(angle) * radius * 0.5,
            y: 0.5 + Math.sin(angle) * radius * 0.5
        });
    }

    points.push(points[0]);
    return normalizePath(resamplePath(points, 64));
}

const heartTemplate = makeHeartTemplate();
const starTemplate = makeStarTemplate();

function templateScore(candidate, template) {
    if (!candidate || !template) return Infinity;

    let best = Infinity;

    for (let degrees = 0; degrees < 360; degrees += 15) {
        const angle = degrees * Math.PI / 180;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);

        const rotated = template.map(p => {
            const x = p.x - 0.5;
            const y = p.y - 0.5;

            return {
                x: x * cos - y * sin + 0.5,
                y: x * sin + y * cos + 0.5
            };
        });

        best = Math.min(
            best,
            comparePaths(candidate, normalizePath(rotated))
        );
    }

    return best;
}

// ---------------- POLYGON CORNERS ----------------
function simplifyOpenPath(points, epsilon) {
    if (points.length <= 2) return points.slice();

    let maxDistance = 0;
    let bestIndex = -1;

    const a = points[0];
    const b = points[points.length - 1];

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;

    for (let i = 1; i < points.length - 1; i++) {
        const p = points[i];

        let t = lenSq === 0
            ? 0
            : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;

        t = Math.max(0, Math.min(1, t));

        const px = a.x + t * dx;
        const py = a.y + t * dy;

        const d = Math.hypot(p.x - px, p.y - py);

        if (d > maxDistance) {
            maxDistance = d;
            bestIndex = i;
        }
    }

    if (maxDistance <= epsilon || bestIndex === -1) {
        return [a, b];
    }

    const left = simplifyOpenPath(
        points.slice(0, bestIndex + 1), epsilon
    );

    const right = simplifyOpenPath(
        points.slice(bestIndex), epsilon
    );

    return [...left.slice(0, -1), ...right];
}

function farthestPointIndex(points, fromIndex) {
    let bestIndex = fromIndex;
    let bestDistance = -1;

    for (let i = 0; i < points.length; i++) {
        const d = distance(points[fromIndex], points[i]);

        if (d > bestDistance) {
            bestDistance = d;
            bestIndex = i;
        }
    }

    return bestIndex;
}

function cyclicSlice(points, start, end) {
    const result = [points[start]];
    let index = start;

    while (index !== end && result.length <= points.length) {
        index = (index + 1) % points.length;
        result.push(points[index]);
    }

    return result;
}

function simplifyClosedShape(ring, diagonal) {
    if (ring.length < 4) return ring.slice();

    const a = farthestPointIndex(ring, 0);
    const b = farthestPointIndex(ring, a);

    const half1 = cyclicSlice(ring, a, b);
    const half2 = cyclicSlice(ring, b, a);

    const epsilon = Math.max(3, diagonal * 0.014);

    const s1 = simplifyOpenPath(half1, epsilon);
    const s2 = simplifyOpenPath(half2, epsilon);

    let vertices = [...s1.slice(0, -1), ...s2.slice(0, -1)];

    const minSeparation = Math.max(7, diagonal * 0.025);
    const deduped = [];

    for (const p of vertices) {
        if (
            !deduped.length ||
            distance(deduped[deduped.length - 1], p) > minSeparation
        ) {
            deduped.push(p);
        }
    }

    if (
        deduped.length > 1 &&
        distance(deduped[0], deduped[deduped.length - 1]) <= minSeparation
    ) {
        deduped.pop();
    }

    let changed = true;

    while (changed && deduped.length > 3) {
        changed = false;

        for (let i = 0; i < deduped.length; i++) {
            const prev = deduped[(i - 1 + deduped.length) % deduped.length];
            const curr = deduped[i];
            const next = deduped[(i + 1) % deduped.length];

            const ax = prev.x - curr.x;
            const ay = prev.y - curr.y;
            const bx = next.x - curr.x;
            const by = next.y - curr.y;

            const denom = Math.hypot(ax, ay) * Math.hypot(bx, by);
            if (!denom) continue;

            const cosine = Math.max(
                -1,
                Math.min(1, (ax * bx + ay * by) / denom)
            );

            const angle = Math.acos(cosine) * 180 / Math.PI;

            if (angle > 158) {
                deduped.splice(i, 1);
                changed = true;
                break;
            }
        }
    }

    return deduped;
}
// ---------------- SHAPE CLASSIFIER ----------------
function recognizeShape(stroke) {
    if (!stroke || stroke.length < 20) return "Unknown shape";

    const raw = toPixels(stroke);

    const minX = Math.min(...raw.map(p => p.x));
    const maxX = Math.max(...raw.map(p => p.x));
    const minY = Math.min(...raw.map(p => p.y));
    const maxY = Math.max(...raw.map(p => p.y));

    const width = maxX - minX;
    const height = maxY - minY;
    const diagonal = Math.hypot(width, height);

    if (width < 45 || height < 40) return "Unknown shape";

    const endGap = distance(raw[0], raw[raw.length - 1]);

    if (endGap > Math.max(38, diagonal * 0.18)) {
        return "Unknown shape";
    }

    const source = raw.slice();

    if (
        source.length > 2 &&
        distance(source[0], source[source.length - 1]) <
        Math.max(18, diagonal * 0.06)
    ) {
        source.pop();
    }

    source.push(source[0]);

    const sampled = resamplePath(source, 96);

    if (sampled.length < 20) return "Unknown shape";

    const ring = sampled;
    const corners = simplifyClosedShape(ring, diagonal);
    const cornerCount = corners.length;

    const normalized = normalizePath(
        resamplePath([...ring, ring[0]], 64)
    );

    if (!normalized) return "Unknown shape";

    const heartScore = templateScore(normalized, heartTemplate);
    const starScore = templateScore(normalized, starTemplate);

    if (heartScore < 0.065) return "Heart";
    if (starScore < 0.065) return "Star";

    if (cornerCount === 3) return "Triangle";

    if (cornerCount === 4) {
        const sides = corners.map((p, i) =>
            distance(p, corners[(i + 1) % 4])
        );

        const shortest = Math.min(...sides);
        const longest = Math.max(...sides);

        const angles = corners.map((p, i) => {
            const prev = corners[(i + 3) % 4];
            const next = corners[(i + 1) % 4];

            const ax = prev.x - p.x;
            const ay = prev.y - p.y;
            const bx = next.x - p.x;
            const by = next.y - p.y;

            const denom = Math.hypot(ax, ay) * Math.hypot(bx, by);

            if (!denom) return 0;

            const cos = Math.max(
                -1,
                Math.min(1, (ax * bx + ay * by) / denom)
            );

            return Math.acos(cos) * 180 / Math.PI;
        });

        const rightAngles = angles.every(
            angle => Math.abs(angle - 90) < 30
        );

        if (shortest > 0 && longest / shortest < 1.28) {
            return rightAngles ? "Square" : "Diamond";
        }

        if (rightAngles) return "Rectangle";

        return "Quadrilateral";
    }

    if (cornerCount === 5) return "Pentagon";
    if (cornerCount === 6) return "Hexagon";

    const center = {
        x: ring.reduce((sum, p) => sum + p.x, 0) / ring.length,
        y: ring.reduce((sum, p) => sum + p.y, 0) / ring.length
    };

    const radii = ring.map(p => distance(p, center));

    const meanRadius =
        radii.reduce((sum, r) => sum + r, 0) / radii.length;

    const variance =
        radii.reduce((sum, r) => sum + (r - meanRadius) ** 2, 0) /
        radii.length;

    const radialVariation =
        meanRadius > 0 ? Math.sqrt(variance) / meanRadius : Infinity;

    const aspect = width / height;

    if (
        aspect > 0.72 &&
        aspect < 1.38 &&
        radialVariation < 0.13
    ) {
        return "Circle";
    }

    return "Unknown shape";
}

// ---------------- SHAPE LABELS ----------------
function createShapeLabel(stroke, shape) {
    if (stroke.labelElement) stroke.labelElement.remove();

    const label = document.createElement("div");

    label.textContent = shape === "Unknown shape"
        ? "Not recognized — try again"
        : "Recognized: " + shape;

    Object.assign(label.style, {
        position: "fixed",
        zIndex: "8",
        padding: "8px 12px",
        borderRadius: "12px",
        background: "rgba(12, 18, 35, 0.90)",
        color: "#ffffff",
        border: "1px solid rgba(100, 255, 220, 0.9)",
        boxShadow: "0 0 14px rgba(64, 255, 224, 0.35)",
        font: "600 14px Arial, sans-serif",
        whiteSpace: "nowrap",
        pointerEvents: "none"
    });

    document.body.appendChild(label);

    stroke.labelElement = label;
    stroke.detectedShape = shape;

    positionShapeLabel(stroke);
}

function positionShapeLabel(stroke) {
    const label = stroke.labelElement;
    if (!label || !stroke.length) return;

    const minX = Math.min(...stroke.map(p => p.x));
    const maxX = Math.max(...stroke.map(p => p.x));
    const minY = Math.min(...stroke.map(p => p.y));
    const maxY = Math.max(...stroke.map(p => p.y));

    const visualRight = (1 - minX) * W();
    const visualLeft = (1 - maxX) * W();

    label.style.left = "0px";
    label.style.top = "0px";

    const labelWidth = label.offsetWidth;
    const labelHeight = label.offsetHeight;

    let left = visualRight + 12;

    if (left + labelWidth > W() - 8) {
        left = visualLeft - labelWidth - 12;
    }

    left = Math.max(8, Math.min(left, W() - labelWidth - 8));

    let top = ((minY + maxY) / 2) * H() - labelHeight / 2;

    top = Math.max(8, Math.min(top, H() - labelHeight - 8));

    label.style.left = left + "px";
    label.style.top = top + "px";
}

function positionAllLabels() {
    if (!strokes) return;

    strokes.forEach(stroke => {
        if (stroke.labelElement) positionShapeLabel(stroke);
    });
}

function finishStroke() {
    const completed = currentStroke;

    currentStroke = null;
    poseLostFrames = 0;

    if (!completed || completed.length < 20) return;

    const shape = recognizeShape(completed);

    createShapeLabel(completed, shape);

    if (shape === "Heart") {
        const minX = Math.min(...completed.map(p => p.x));
        const maxX = Math.max(...completed.map(p => p.x));
        const minY = Math.min(...completed.map(p => p.y));
        const maxY = Math.max(...completed.map(p => p.y));

        triggerMagic(
            ((minX + maxX) / 2) * W(),
            ((minY + maxY) / 2) * H(),
            true
        );
    } else {
        message.textContent = shape === "Unknown shape"
            ? "Shape not recognized. Draw a larger closed shape."
            : "Recognized: " + shape + " ✨";
    }
}

// ---------------- DRAWING TRAILS ----------------
function drawStrokes() {
    ctx.save();

    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#40ffe0";
    ctx.shadowColor = "#40ffe0";
    ctx.shadowBlur = 16;

    for (const stroke of strokes) {
        if (stroke.length < 2) continue;

        ctx.beginPath();
        ctx.moveTo(stroke[0].x * W(), stroke[0].y * H());

        for (let i = 1; i < stroke.length; i++) {
            ctx.lineTo(stroke[i].x * W(), stroke[i].y * H());
        }

        ctx.stroke();
    }

    ctx.restore();
}

// ---------------- FLOWER / HEART PARTICLES ----------------
function addParticle(x, y, targetX, targetY, options = {}) {
    particles.push({
        x,
        y,
        targetX,
        targetY,
        life: 1,
        size: options.size ?? (2 + Math.random() * 3),
        hue: options.hue ?? 320,
        speed: options.speed ?? (0.04 + Math.random() * 0.04),
        sparkle: options.sparkle ?? false
    });
}

function createHeart(x, y) {
    const scale = Math.min(W(), H()) * 0.018;

    for (let i = 0; i < 220; i++) {
        const t = 2 * Math.PI * i / 220;

        const hx = 16 * Math.pow(Math.sin(t), 3);

        const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t)
            - 2 * Math.cos(3 * t) - Math.cos(4 * t));

        addParticle(x, y, x + hx * scale, y + hy * scale, {
            size: 2 + Math.random() * 2,
            hue: 320 + Math.random() * 35,
            speed: 0.07
        });
    }
}

function createFlower(x, y, size = 25) {
    const colours = [315, 330, 345, 285, 45];

    for (let i = 0; i < 10; i++) {
        const angle = 2 * Math.PI * i / 10;

        const px = x + Math.cos(angle) * size;
        const py = y + Math.sin(angle) * size;

        for (let j = 0; j < 8; j++) {
            const spread = Math.random() * 7;

            addParticle(
                x,
                y,
                px + Math.cos(angle) * spread,
                py + Math.sin(angle) * spread,
                {
                    size: 2 + Math.random() * 3,
                    hue: colours[i % colours.length]
                }
            );
        }
    }

    for (let i = 0; i < 16; i++) {
        const angle = Math.random() * 2 * Math.PI;
        const radius = Math.random() * 7;

        addParticle(
            x,
            y,
            x + Math.cos(angle) * radius,
            y + Math.sin(angle) * radius,
            {
                size: 3,
                hue: 45,
                sparkle: true
            }
        );
    }
}

function createSparkles(x, y) {
    for (let i = 0; i < 90; i++) {
        const angle = Math.random() * 2 * Math.PI;
        const radius = 35 + Math.random() * 150;

        addParticle(
            x,
            y,
            x + Math.cos(angle) * radius,
            y + Math.sin(angle) * radius,
            {
                size: 1.5 + Math.random() * 3,
                hue: 40 + Math.random() * 45,
                sparkle: true
            }
        );
    }
}

function triggerMagic(x = W() / 2, y = H() / 2, drawn = false) {
    const now = Date.now();

    if (now - lastMagicTime < 2200) return;

    lastMagicTime = now;
    magicActive = true;

    createHeart(x, y);
    createSparkles(x, y);

    for (let i = 0; i < 8; i++) {
        const angle = 2 * Math.PI * i / 8;

        createFlower(
            x + Math.cos(angle) * 110,
            y + Math.sin(angle) * 85,
            20 + Math.random() * 9
        );
    }

    message.textContent = drawn
        ? "Heart recognized! Flowers are blooming! ❤️🌸"
        : "Magic blooms! ❤️🌸";

    setTimeout(() => {
        magicActive = false;
    }, 2800);
}

// ---------------- HAND SKELETON ----------------
function drawHand(hand) {
    const connections = [
        [0,1],[1,2],[2,3],[3,4],
        [0,5],[5,6],[6,7],[7,8],
        [5,9],[9,10],[10,11],[11,12],
        [9,13],[13,14],[14,15],[15,16],
        [13,17],[17,18],[18,19],[19,20],[0,17]
    ];

    ctx.save();

    ctx.lineWidth = 3;
    ctx.strokeStyle = "#58ffd2";
    ctx.shadowColor = "#58ffd2";
    ctx.shadowBlur = 8;

    connections.forEach(([a, b]) => {
        ctx.beginPath();
        ctx.moveTo(hand[a].x * W(), hand[a].y * H());
        ctx.lineTo(hand[b].x * W(), hand[b].y * H());
        ctx.stroke();
    });

    hand.forEach(point => {
        ctx.beginPath();
        ctx.arc(point.x * W(), point.y * H(), 3, 0, 2 * Math.PI);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
    });

    ctx.restore();
}
// ---------------- DRAWING TRAILS ----------------
function drawStrokes() {
    ctx.save();
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#40ffe0";
    ctx.shadowColor = "#40ffe0";
    ctx.shadowBlur = 16;

    for (const stroke of strokes) {
        if (stroke.length < 2) continue;

        ctx.beginPath();
        ctx.moveTo(stroke[0].x * W(), stroke[0].y * H());

        for (let i = 1; i < stroke.length; i++) {
            ctx.lineTo(stroke[i].x * W(), stroke[i].y * H());
        }

        ctx.stroke();
    }

    ctx.restore();
}

// ---------------- FLOWER / HEART PARTICLES ----------------
function addParticle(x, y, targetX, targetY, options = {}) {
    particles.push({
        x, y, targetX, targetY,
        life: 1,
        size: options.size ?? (2 + Math.random() * 3),
        hue: options.hue ?? 320,
        speed: options.speed ?? (0.04 + Math.random() * 0.04),
        sparkle: options.sparkle ?? false
    });
}

function createHeart(x, y) {
    const scale = Math.min(W(), H()) * 0.018;

    for (let i = 0; i < 220; i++) {
        const t = 2 * Math.PI * i / 220;
        const hx = 16 * Math.pow(Math.sin(t), 3);

        const hy = -(13 * Math.cos(t) - 5 * Math.cos(2 * t)
            - 2 * Math.cos(3 * t) - Math.cos(4 * t));

        addParticle(x, y, x + hx * scale, y + hy * scale, {
            size: 2 + Math.random() * 2,
            hue: 320 + Math.random() * 35,
            speed: 0.07
        });
    }
}

function createFlower(x, y, size = 25) {
    const colours = [315, 330, 345, 285, 45];

    for (let i = 0; i < 10; i++) {
        const angle = 2 * Math.PI * i / 10;
        const px = x + Math.cos(angle) * size;
        const py = y + Math.sin(angle) * size;

        for (let j = 0; j < 8; j++) {
            const spread = Math.random() * 7;

            addParticle(
                x, y,
                px + Math.cos(angle) * spread,
                py + Math.sin(angle) * spread,
                {
                    size: 2 + Math.random() * 3,
                    hue: colours[i % colours.length]
                }
            );
        }
    }

    for (let i = 0; i < 16; i++) {
        const angle = Math.random() * 2 * Math.PI;
        const radius = Math.random() * 7;

        addParticle(
            x, y,
            x + Math.cos(angle) * radius,
            y + Math.sin(angle) * radius,
            {
                size: 3,
                hue: 45,
                sparkle: true
            }
        );
    }
}

function createSparkles(x, y) {
    for (let i = 0; i < 90; i++) {
        const angle = Math.random() * 2 * Math.PI;
        const radius = 35 + Math.random() * 150;

        addParticle(
            x, y,
            x + Math.cos(angle) * radius,
            y + Math.sin(angle) * radius,
            {
                size: 1.5 + Math.random() * 3,
                hue: 40 + Math.random() * 45,
                sparkle: true
            }
        );
    }
}

function triggerMagic(x = W() / 2, y = H() / 2, drawn = false) {
    const now = Date.now();

    if (now - lastMagicTime < 2200) return;

    lastMagicTime = now;
    magicActive = true;

    createHeart(x, y);
    createSparkles(x, y);

    for (let i = 0; i < 8; i++) {
        const angle = 2 * Math.PI * i / 8;

        createFlower(
            x + Math.cos(angle) * 110,
            y + Math.sin(angle) * 85,
            20 + Math.random() * 9
        );
    }

    message.textContent = drawn
        ? "Heart recognized! Flowers are blooming! ❤️🌸"
        : "Magic blooms! ❤️🌸";

    setTimeout(() => {
        magicActive = false;
    }, 2800);
}

// ---------------- HAND SKELETON ----------------
function drawHand(hand) {
    const connections = [
        [0,1],[1,2],[2,3],[3,4],
        [0,5],[5,6],[6,7],[7,8],
        [5,9],[9,10],[10,11],[11,12],
        [9,13],[13,14],[14,15],[15,16],
        [13,17],[17,18],[18,19],[19,20],[0,17]
    ];

    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#58ffd2";
    ctx.shadowColor = "#58ffd2";
    ctx.shadowBlur = 8;

    connections.forEach(([a, b]) => {
        ctx.beginPath();
        ctx.moveTo(hand[a].x * W(), hand[a].y * H());
        ctx.lineTo(hand[b].x * W(), hand[b].y * H());
        ctx.stroke();
    });

    hand.forEach(point => {
        ctx.beginPath();
        ctx.arc(point.x * W(), point.y * H(), 3, 0, 2 * Math.PI);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
    });

    ctx.restore();
}

// ---------------- GESTURE EFFECTS ----------------
function createGestureBurst(x, y, hue, count = 90) {
    for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const radius = 35 + Math.random() * 115;

        addParticle(
            x, y,
            x + Math.cos(angle) * radius,
            y + Math.sin(angle) * radius,
            {
                size: 2 + Math.random() * 3,
                hue: hue + Math.random() * 18,
                speed: 0.06 + Math.random() * 0.035,
                sparkle: i % 4 === 0
            }
        );
    }
}

function showGesture(gesture) {
    const now = Date.now();

    if (now - lastGestureEffectTime < 900) return;

    lastGestureEffectTime = now;

    const effects = {
        "Thumbs Up": {
            emoji: "👍",
            text: "Thumbs Up — Like!",
            hue: 125
        },
        "Thumbs Down": {
            emoji: "👎",
            text: "Thumbs Down — Dislike!",
            hue: 5
        },
        "Peace": {
            emoji: "✌️",
            text: "Peace Sign — Victory!",
            hue: 275
        },
        "OK": {
            emoji: "👌",
            text: "OK Sign — Perfect!",
            hue: 45
        },
        "Open Palm": {
            emoji: "✋",
            text: "Open Palm — Hello!",
            hue: 185
        }
    };

    const effect = effects[gesture];

    if (!effect) return;

    message.textContent = `${effect.text} ${effect.emoji}`;

    createGestureBurst(W() / 2, H() / 2, effect.hue);
}

function fingerIsExtended(hand, tipIndex, pipIndex) {
    const wrist = hand[0];

    const tipDistance = distance(hand[tipIndex], wrist);
    const pipDistance = distance(hand[pipIndex], wrist);

    return tipDistance > pipDistance * 1.12;
}

function classifyGesture(hand) {
    const indexUp = fingerIsExtended(hand, 8, 6);
    const middleUp = fingerIsExtended(hand, 12, 10);
    const ringUp = fingerIsExtended(hand, 16, 14);
    const pinkyUp = fingerIsExtended(hand, 20, 18);

    const indexDown = !indexUp;
    const middleDown = !middleUp;
    const ringDown = !ringUp;
    const pinkyDown = !pinkyUp;

    const palmSize = Math.max(distance(hand[0], hand[9]), 0.001);

    const thumbToIndexBase = distance(hand[4], hand[5]);
    const thumbIpToIndexBase = distance(hand[3], hand[5]);

    const thumbExtended =
        thumbToIndexBase > thumbIpToIndexBase * 1.12;

    const thumbUp =
        hand[4].y < hand[3].y - palmSize * 0.12;

    const thumbDown =
        hand[4].y > hand[3].y + palmSize * 0.12;

    const pinchDistance = distance(hand[4], hand[8]);

    // OK gesture
    if (
        pinchDistance < palmSize * 0.38 &&
        middleUp && ringUp && pinkyUp
    ) {
        return "OK";
    }

    // Peace gesture
    if (indexUp && middleUp && ringDown && pinkyDown) {
        return "Peace";
    }

    // Thumbs up
    if (
        thumbExtended && thumbUp &&
        indexDown && middleDown && ringDown && pinkyDown
    ) {
        return "Thumbs Up";
    }

    // Thumbs down
    if (
        thumbExtended && thumbDown &&
        indexDown && middleDown && ringDown && pinkyDown
    ) {
        return "Thumbs Down";
    }

    // Open palm
    if (indexUp && middleUp && ringUp && pinkyUp) {
        return "Open Palm";
    }

    return "";
}

function detectSingleHandGesture() {
    if (detectedHands.length !== 1) {
        gestureCandidate = "";
        gestureCandidateFrames = 0;
        neutralGestureFrames = 0;
        return;
    }

    const gesture = classifyGesture(detectedHands[0]);

    if (!gesture) {
        gestureCandidate = "";
        gestureCandidateFrames = 0;

        if (activeGesture) {
            neutralGestureFrames++;

            if (neutralGestureFrames >= 8) {
                activeGesture = "";
                neutralGestureFrames = 0;
            }
        }

        return;
    }

    neutralGestureFrames = 0;

    if (gesture === gestureCandidate) {
        gestureCandidateFrames++;
    } else {
        gestureCandidate = gesture;
        gestureCandidateFrames = 1;
    }

    if (gestureCandidateFrames >= 5 && activeGesture !== gesture) {
        activeGesture = gesture;
        showGesture(gesture);
    }
}

// ---------------- TWO-HAND HEART GESTURE ----------------
function detectHeart() {
    if (detectedHands.length < 2) {
        heartFrames = 0;
        return;
    }

    const hand1 = detectedHands[0];
    const hand2 = detectedHands[1];

    const thumbsClose = distance(hand1[4], hand2[4]);
    const indexClose = distance(hand1[8], hand2[8]);

    const averageSize = (
        distance(hand1[0], hand1[9]) +
        distance(hand2[0], hand2[9])
    ) / 2;

    const threshold = averageSize * 1.1;

    if (thumbsClose < threshold && indexClose < threshold) {
        heartFrames++;

        if (heartFrames >= 3) {
            triggerMagic(W() / 2, H() / 2, false);
            heartFrames = 0;
        }
    } else {
        heartFrames = 0;
    }
}

// ---------------- ANIMATE PARTICLES ----------------
function animateParticles() {
    particles = particles.filter(p => p.life > 0.02);

    for (const p of particles) {
        p.x += (p.targetX - p.x) * p.speed;
        p.y += (p.targetY - p.y) * p.speed;
        p.life -= 0.0045;

        ctx.save();

        ctx.globalAlpha = Math.max(0, p.life);
        ctx.fillStyle = `hsl(${p.hue}, 100%, 70%)`;
        ctx.shadowColor = `hsl(${p.hue}, 100%, 65%)`;
        ctx.shadowBlur = p.sparkle ? 18 : 12;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, 2 * Math.PI);
        ctx.fill();

        ctx.restore();
    }
}

// ---------------- MAIN LOOP ----------------
function animate() {
    ctx.clearRect(0, 0, W(), H());

    drawStrokes();
    detectedHands.forEach(drawHand);
    animateParticles();

    requestAnimationFrame(animate);
}

animate();

// ---------------- MEDIAPIPE ----------------
const hands = new Hands({
    locateFile: file =>
        `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
});

hands.setOptions({
    maxNumHands: 2,
    modelComplexity: 1,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6
});

hands.onResults(results => {
    detectedHands = results.multiHandLandmarks || [];

    recordDrawing();
    detectHeart();
    detectSingleHandGesture();
});

// ---------------- CAMERA ----------------
const camera = new Camera(video, {
    onFrame: async () => {
        if (video.readyState >= 2) {
            await hands.send({ image: video });
        }
    },
    width: 1280,
    height: 720
});

camera.start().catch(error => {
    console.error("Camera error:", error);
    message.textContent = "Allow camera permission and refresh 🔄";
});

// C clears all drawings and labels.
window.addEventListener("keydown", event => {
    if (event.key.toLowerCase() === "c") {
        strokes.forEach(stroke => {
            if (stroke.labelElement) {
                stroke.labelElement.remove();
            }
        });

        strokes = [];
        currentStroke = null;
        poseLostFrames = 0;

        message.textContent = "Draw a closed shape with your finger ✍️";
    }
});