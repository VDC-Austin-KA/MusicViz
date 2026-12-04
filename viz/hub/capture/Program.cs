// Ackerworks Viz hub capture (Windows): records ONLY the official Spotify app's output (WASAPI
// process loopback, never a microphone) as s16le 44.1 kHz stereo and pushes it to the hub
// container on tcp 127.0.0.1:7777 (HUB_PCM_TCP). Reconnects/re-attaches forever; runs hidden.
using System.Diagnostics;
using System.Net.Sockets;
using NAudio.CoreAudioApi;
using NAudio.Wave;

var host = Environment.GetEnvironmentVariable("HUB_PCM_HOST") ?? "127.0.0.1";
var port = int.TryParse(Environment.GetEnvironmentVariable("HUB_PCM_PORT"), out var p) ? p : 7777;
var procName = Environment.GetEnvironmentVariable("HUB_CAPTURE_PROCESS") ?? "Spotify";
var logPath = Path.Combine(AppContext.BaseDirectory, "capture.log");
void Log(string m) { try { File.AppendAllText(logPath, $"{DateTime.Now:s} {m}\n"); } catch { } }

// The Spotify root process (its children are renderer/GPU helpers; includeTree covers them).
static int? SpotifyRoot(string name)
{
    var all = Process.GetProcessesByName(name);
    var ids = all.Select(x => x.Id).ToHashSet();
    foreach (var pr in all)
    {
        try
        {
            using var q = new System.Management.ManagementObjectSearcher($"SELECT ParentProcessId FROM Win32_Process WHERE ProcessId={pr.Id}");
            var parent = q.Get().Cast<System.Management.ManagementObject>().Select(o => Convert.ToInt32(o["ParentProcessId"])).FirstOrDefault();
            if (!ids.Contains(parent)) return pr.Id;
        }
        catch { }
    }
    return all.FirstOrDefault()?.Id;
}

Log("start");
_ = Media.RunForever(host, port + 1, Log);
while (true)
{
    try
    {
        var gen = Media.Generation;
        var pid = SpotifyRoot(procName);
        if (pid is null) { await Task.Delay(3000); continue; }
        using var tcp = new TcpClient { NoDelay = true };
        await tcp.ConnectAsync(host, port);
        var net = tcp.GetStream();
        var capture = await new WasapiRecorderBuilder()
            .WithProcessLoopback((uint)pid.Value, ProcessLoopbackMode.IncludeTargetProcessTree)
            .WithFormat(new WaveFormat(44100, 16, 2))
            .BuildAsync();
        var done = new TaskCompletionSource();
        long bytes = 0;
        var last = DateTime.UtcNow;
        capture.DataAvailable += (data, flags, _, _) =>
        {
            try
            {
                if (flags.HasFlag(AudioClientBufferFlags.Silent)) net.Write(new byte[data.Length]);
                else net.Write(data);
                Interlocked.Add(ref bytes, data.Length);
            }
            catch { done.TrySetResult(); }
        };
        capture.RecordingStopped += (_, _) => done.TrySetResult();
        capture.StartRecording();
        Log($"capturing Spotify pid {pid} -> {host}:{port}");
        while (!done.Task.IsCompleted)
        {
            await Task.WhenAny(done.Task, Task.Delay(3000));
            if (Media.Generation != gen) { Log("control link reconnected"); break; }
            var b = Interlocked.Exchange(ref bytes, 0);
            var secs = (DateTime.UtcNow - last).TotalSeconds; last = DateTime.UtcNow;
            var rate = b / secs / 176400.0;
            if (rate < 0.9 || rate > 1.1) Log($"rate {rate:F2}x realtime");
            if (b == 0) { Log("no audio packets; re-attaching"); break; }
            try { if (Process.GetProcessById(pid.Value).HasExited) break; } catch { break; }
        }
        capture.StopRecording();
        capture.Dispose();
        Log("capture ended; re-attaching");
    }
    catch (Exception ex) { Log(ex.Message); }
    await Task.Delay(2000);
}
