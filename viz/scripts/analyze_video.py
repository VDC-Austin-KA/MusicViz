"""Quantitative motion/colour/audio analysis of reference videos (numpy + ffmpeg only).
Usage: python3 -I analyze.py <video> <label>  -> prints JSON
"""
import json, subprocess, sys
import numpy as np

path, label = sys.argv[1], sys.argv[2]
W = 128  # analysis width


def probe(p):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate:format=duration',
                          '-of', 'json', p], capture_output=True, text=True).stdout
    return json.loads(out)


info = probe(path)
vs = [s for s in info['streams'] if s['codec_type'] == 'video'][0]
has_audio = any(s['codec_type'] == 'audio' for s in info['streams'])
w0, h0 = vs['width'], vs['height']
num, den = map(int, vs['r_frame_rate'].split('/'))
fps_src = num / den
dur = float(info['format']['duration'])
H = int(round(W * h0 / w0 / 2) * 2)
FPS = 20.0
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'fps={FPS},scale={W}:{H}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                     capture_output=True).stdout
fr = np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3).astype(np.float32) / 255.0
n = len(fr)
lum = fr @ np.array([0.2126, 0.7152, 0.0722], np.float32)

# --- colour ---
mx = fr.max(-1); mn = fr.min(-1)
sat = np.where(mx > 1e-3, (mx - mn) / np.maximum(mx, 1e-3), 0)
r, g, b = fr[..., 0], fr[..., 1], fr[..., 2]
d = np.maximum(mx - mn, 1e-6)
hue = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) / 6.0
# circular mean hue per frame weighted by saturation*value
ang = hue * 2 * np.pi
wgt = sat * mx
hx = (np.cos(ang) * wgt).sum((1, 2)); hy = (np.sin(ang) * wgt).sum((1, 2))
hue_frame = (np.arctan2(hy, hx) / (2 * np.pi)) % 1.0
hue_unwrapped = np.unwrap(hue_frame * 2 * np.pi) / (2 * np.pi)
hue_rate = float(np.median(np.abs(np.diff(hue_unwrapped))) * FPS * 360) if n > 1 else 0.0  # deg/s
# hue histogram (12 bins) weighted
hb = np.histogram(hue.ravel(), bins=12, range=(0, 1), weights=wgt.ravel())[0]
hb = (hb / hb.sum()).round(3).tolist()

# dominant colours by simple k-means (k=6) on subsampled pixels
px = fr[:, ::4, ::4].reshape(-1, 3)
rng = np.random.default_rng(0)
px = px[rng.choice(len(px), min(20000, len(px)), replace=False)]
cents = px[rng.choice(len(px), 6, replace=False)]
for _ in range(12):
    lab = ((px[:, None, :] - cents[None]) ** 2).sum(-1).argmin(1)
    cents = np.array([px[lab == k].mean(0) if (lab == k).any() else cents[k] for k in range(6)])
counts = np.bincount(lab, minlength=6) / len(lab)
order = np.argsort(-counts)
palette = [{'hex': '#%02x%02x%02x' % tuple((cents[k] * 255).astype(int)), 'share': round(float(counts[k]), 3)} for k in order]

# --- motion: frame difference & hard cuts ---
diff = np.abs(np.diff(lum, axis=0)).mean((1, 2)) * 255 if n > 1 else np.zeros(1)
med = np.median(diff)
cuts = [round(i / FPS, 2) for i, v in enumerate(diff) if v > max(25, med * 4)]

# --- optical flow via vectorised block matching on luminance (8px blocks, +-4 search) ---
B, S = 8, 4
Hb, Wb = (H - 2 * S) // B, (W - 2 * S) // B
cy, cx = H / 2, W / 2
yc = S + np.arange(Hb) * B + B / 2 - cy
xc = S + np.arange(Wb) * B + B / 2 - cx
X, Y = np.meshgrid(xc, yc)
R = np.hypot(X, Y) + 1e-6
disp = [(dx, dy) for dy in range(-S, S + 1) for dx in range(-S, S + 1)]
DX = np.array([d[0] for d in disp]); DY = np.array([d[1] for d in disp])
radial, tangential, speed, dirx, diry = [], [], [], [], []
for t in range(n - 1):
    a = lum[t][S:S + Hb * B, S:S + Wb * B]
    tex = a.reshape(Hb, B, Wb, B).std((1, 3)) > 0.01
    costs = np.empty((len(disp), Hb, Wb), np.float32)
    for k, (dx, dy) in enumerate(disp):
        c = lum[t + 1][S + dy:S + dy + Hb * B, S + dx:S + dx + Wb * B]
        costs[k] = np.abs(c - a).reshape(Hb, B, Wb, B).sum((1, 3))
    best = costs.argmin(0)
    # prefer zero motion on ties
    zero = disp.index((0, 0))
    best = np.where(costs[zero] <= costs.min(0) + 1e-4, zero, best)
    fx = np.where(tex, DX[best], 0).astype(np.float32); fy = np.where(tex, DY[best], 0).astype(np.float32)
    radial.append(float(((fx * X + fy * Y) / R).mean()))
    tangential.append(float(((-fx * Y + fy * X) / R).mean()))
    speed.append(float(np.hypot(fx, fy).mean()))
    dirx.append(float(fx.mean())); diry.append(float(fy.mean()))
radial = np.array(radial); tangential = np.array(tangential); speed = np.array(speed)
px_scale = w0 / W  # convert to source pixels

# --- symmetry ---
def mirror_score(img):
    return float(1 - np.abs(img - img[:, ::-1]).mean() / (img.std() + 1e-6) / 2)

lr = np.mean([mirror_score(l) for l in lum[:: max(1, n // 20)]])
tb = np.mean([mirror_score(l.T) for l in lum[:: max(1, n // 20)]])
# rotational n-fold via polar resampling of a centred square
sq = min(H, W)
yy, xx = np.mgrid[0:sq, 0:sq] - sq / 2
rr = np.hypot(xx, yy); th = np.arctan2(yy, xx)
NA, NR = 360, sq // 2
ag = np.linspace(-np.pi, np.pi, NA, endpoint=False); rg = np.linspace(2, sq / 2 - 1, NR)
PY = (cy + np.outer(rg, np.sin(ag))).astype(int).clip(0, H - 1)
PX = (cx + np.outer(rg, np.cos(ag))).astype(int).clip(0, W - 1)
fold_scores = {}
samples = lum[:: max(1, n // 20)]
for k in (2, 3, 4, 5, 6, 8, 10, 12):
    sh = NA // k
    s = []
    for l in samples:
        pol = l[PY, PX]
        s.append(1 - np.abs(pol - np.roll(pol, sh, axis=1)).mean() / (pol.std() + 1e-6) / 2)
    fold_scores[k] = round(float(np.mean(s)), 3)

# --- loop period: frame self-similarity ---
flat = lum.reshape(n, -1)
flat = flat - flat.mean(1, keepdims=True)
nrm = np.linalg.norm(flat, axis=1) + 1e-6
sim0 = (flat @ flat[0]) / (nrm * nrm[0])
period = None
if n > FPS:
    cand = [(sim0[i], i) for i in range(int(FPS * 0.4), n) if sim0[i] > 0.9]
    if cand:
        period = round(max(cand)[1] / FPS, 2)

# --- brightness rhythm: dominant periodicity of mean luminance ---
mlum = lum.mean((1, 2))
def dominant_period(sig):
    s = sig - sig.mean()
    if len(s) < 8 or s.std() < 1e-4:
        return None, 0.0
    ac = np.correlate(s, s, 'full')[len(s) - 1:]
    ac /= ac[0]
    lo = int(FPS * 0.25)
    if len(ac) <= lo + 2:
        return None, 0.0
    k = lo + int(np.argmax(ac[lo:]))
    return round(k / FPS, 2), round(float(ac[k]), 2)
lum_period, lum_period_strength = dominant_period(mlum)
spd_period, spd_period_strength = dominant_period(speed) if len(speed) else (None, 0)

# --- audio coupling ---
audio = None
if has_audio:
    SR = 11025
    pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True).stdout
    x = np.frombuffer(pcm, np.float32)
    hop = int(SR / FPS); N = 2048
    frames = max(0, (len(x) - N) // hop)
    win = np.hanning(N)
    freqs = np.fft.rfftfreq(N, 1 / SR)
    bands = {'sub_bass': (20, 150), 'low_mid': (150, 500), 'mid': (500, 2000), 'high': (2000, 5500)}
    env = {k: [] for k in bands}; rms = []; flux = []; prev = None
    for f in range(frames):
        seg = x[f * hop: f * hop + N] * win
        m = np.abs(np.fft.rfft(seg))
        for k, (lo, hi) in bands.items():
            env[k].append(float(np.sqrt((m[(freqs >= lo) & (freqs < hi)] ** 2).mean())))
        rms.append(float(np.sqrt((x[f * hop: f * hop + N] ** 2).mean())))
        lm = np.log1p(m * 10)
        flux.append(float(np.maximum(lm - prev, 0).sum()) if prev is not None else 0.0)
        prev = lm
    L = min(frames, n - 1)
    vis = {'brightness': mlum[:L], 'motion': diff[:L], 'flow_speed': speed[:L], 'radial_flow': radial[:L]}
    def xcorr(a, v, maxlag=int(FPS * 0.6)):
        a = (np.array(a[:L]) - np.mean(a[:L])) / (np.std(a[:L]) + 1e-9)
        v = (np.array(v) - np.mean(v)) / (np.std(v) + 1e-9)
        best = (0.0, 0)
        for lag in range(-maxlag, maxlag + 1):  # positive lag: visual trails audio
            if lag >= 0:
                c = np.mean(a[:L - lag] * v[lag:]) if L - lag > 4 else 0
            else:
                c = np.mean(a[-lag:] * v[:L + lag]) if L + lag > 4 else 0
            if abs(c) > abs(best[0]):
                best = (float(c), lag)
        return {'r': round(best[0], 2), 'lag_ms': int(best[1] / FPS * 1000)}
    coupling = {}
    for ak, av in list(env.items()) + [('rms', rms), ('flux', flux)]:
        coupling[ak] = {vk: xcorr(av, vv) for vk, vv in vis.items()}
    # tempo of audio flux
    fl = np.array(flux[:L])
    tp, ts = dominant_period(fl)
    audio = {'coupling': coupling, 'audio_flux_period_s': tp, 'bpm_guess': round(60 / tp, 1) if tp else None,
             'rms_db_mean': round(float(20 * np.log10(np.mean(rms) + 1e-9)), 1)}

def stats(a):
    a = np.asarray(a)
    return {'mean': round(float(a.mean()), 3), 'p10': round(float(np.percentile(a, 10)), 3), 'p90': round(float(np.percentile(a, 90)), 3)} if len(a) else None

out = {
    'label': label, 'file': path.split('/')[-1], 'size': [w0, h0], 'fps': fps_src, 'duration_s': round(dur, 2), 'has_audio': has_audio,
    'frame_delta_0_255': stats(diff), 'hard_cuts_s': cuts,
    'flow_speed_px_per_s': {k: round(v * px_scale * FPS, 1) for k, v in stats(speed).items()} if len(speed) else None,
    'radial_flow_px_per_s': {k: round(v * px_scale * FPS, 1) for k, v in stats(radial).items()} if len(radial) else None,
    'tangential_flow_px_per_s': {k: round(v * px_scale * FPS, 1) for k, v in stats(tangential).items()} if len(tangential) else None,
    'mean_dir_px_per_s': [round(float(np.mean(dirx)) * px_scale * FPS, 1), round(float(np.mean(diry)) * px_scale * FPS, 1)] if dirx else None,
    'brightness': stats(mlum), 'brightness_period_s': lum_period, 'brightness_period_strength': lum_period_strength,
    'flow_speed_period_s': spd_period, 'flow_speed_period_strength': spd_period_strength,
    'saturation_mean': round(float(sat.mean()), 3), 'dark_fraction_lt_0.08': round(float((lum < 0.08).mean()), 3),
    'highlight_fraction_gt_0.85': round(float((lum > 0.85).mean()), 3),
    'hue_drift_deg_per_s_median': round(hue_rate, 1), 'hue_hist_12': hb,
    'palette': palette, 'mirror_lr': round(lr, 3), 'mirror_tb': round(tb, 3), 'rot_fold_scores': fold_scores,
    'loop_period_s': period, 'audio': audio,
}
print(json.dumps(out))
