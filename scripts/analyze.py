# usage: python3 scripts/analyze.py in.wav [out.png]
import sys, wave, numpy as np
w = wave.open(sys.argv[1]); sr = w.getframerate(); n = w.getnframes()
x = np.frombuffer(w.readframes(n), '<i2').reshape(-1, 2).astype(np.float32) / 32768
print(f"len {n/sr:.2f}s sr {sr} peak {np.abs(x).max():.3f} rms {20*np.log10(np.sqrt((x**2).mean())+1e-12):.1f} dBFS clipped {(np.abs(x)>0.999).sum()}")
sec = x[: n // sr * sr].reshape(-1, sr, 2)
r = 20 * np.log10(np.sqrt((sec ** 2).mean((1, 2))) + 1e-9)
print("rms/sec:", ' '.join(f"{v:.0f}" for v in r))
d = np.abs(np.diff(x, axis=0)).max(1)
print("max sample jump", d.max().round(3), "at", (d.argmax()/sr).round(2))
corr = np.corrcoef(x[:,0], x[:,1])[0,1]; print("L/R corr", corr.round(3))
if len(sys.argv) > 2:
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    m = x.mean(1); N = 2048; hop = 1024
    frames = np.lib.stride_tricks.sliding_window_view(m, N)[::hop] * np.hanning(N)
    S = 20 * np.log10(np.abs(np.fft.rfft(frames, axis=1)) + 1e-7)
    fig, ax = plt.subplots(2, 1, figsize=(16, 8), gridspec_kw={'height_ratios': [3, 1]})
    ax[0].imshow(S.T[:600], origin='lower', aspect='auto', vmin=-90, vmax=10, extent=[0, n / sr, 0, 600 * sr / N], cmap='magma')
    ax[0].set_ylabel('Hz')
    ax[1].plot(np.arange(len(r)), r); ax[1].set_xlim(0, n / sr); ax[1].set_ylabel('dB')
    plt.tight_layout(); plt.savefig(sys.argv[2], dpi=70)
