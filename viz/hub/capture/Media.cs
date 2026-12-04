// Now-playing + transport for the Spotify desktop app via Windows media controls (GSMTC).
// Second TCP link to the hub (port+1): sends one JSON line per change, receives JSON commands.
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Windows.Media.Control;

static class Media
{
    /// <summary>Bumps on every (re)connect of the control link; the PCM link follows it (Docker's port
    /// proxy keeps the host side of a dead PCM socket writable, so the control link is the signal).</summary>
    public static volatile int Generation;

    public static async Task RunForever(string host, int port, Action<string> log)
    {
        while (true)
        {
            try { await RunOnce(host, port); }
            catch (Exception ex) { log("media: " + ex.Message); }
            await Task.Delay(3000);
        }
    }

    static async Task<GlobalSystemMediaTransportControlsSession?> Spotify()
    {
        var mgr = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
        return mgr.GetSessions().FirstOrDefault(s => s.SourceAppUserModelId.Contains("Spotify", StringComparison.OrdinalIgnoreCase));
    }

    static async Task RunOnce(string host, int port)
    {
        using var tcp = new TcpClient();
        await tcp.ConnectAsync(host, port);
        var net = tcp.GetStream();
        Generation++;
        var reader = new StreamReader(net, Encoding.UTF8);
        var gate = new SemaphoreSlim(1);
        async Task Send(object o)
        {
            var b = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(o) + "\n");
            await gate.WaitAsync();
            try { await net.WriteAsync(b); } finally { gate.Release(); }
        }

        var commands = Task.Run(async () =>
        {
            // Once the hub has pinged (every 3 s), 10 s of silence means it restarted behind Docker's
            // port proxy, which never closes our end; drop the link so both links reconnect.
            var pinged = false;
            while (true)
            {
                var read = reader.ReadLineAsync();
                if (pinged && await Task.WhenAny(read, Task.Delay(10000)) != read) break;
                var line = await read;
                if (line is null) break;
                try
                {
                    using var doc = JsonDocument.Parse(line);
                    var cmd = doc.RootElement.GetProperty("cmd").GetString();
                    if (cmd == "ping") { pinged = true; continue; }
                    var uri = doc.RootElement.TryGetProperty("uri", out var u) ? u.GetString() : null;
                    var s = await Spotify();
                    if (cmd == "play" && uri is { Length: > 0 } && uri.StartsWith("spotify:"))
                    {
                        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri) { UseShellExecute = true });
                        await Task.Delay(1500);
                        s = await Spotify();
                    }
                    if (s is null) continue;
                    _ = cmd switch
                    {
                        "play" or "resume" => await s.TryPlayAsync(),
                        "pause" => await s.TryPauseAsync(),
                        "playpause" => await s.TryTogglePlayPauseAsync(),
                        "next" => await s.TrySkipNextAsync(),
                        "prev" => await s.TrySkipPreviousAsync(),
                        _ => false,
                    };
                }
                catch { }
            }
        });

        string last = "";
        while (!commands.IsCompleted)
        {
            var s = await Spotify();
            object state;
            if (s is null) state = new { present = false };
            else
            {
                var p = await s.TryGetMediaPropertiesAsync();
                var info = s.GetPlaybackInfo();
                var tl = s.GetTimelineProperties();
                state = new
                {
                    present = true,
                    playing = info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing,
                    title = p?.Title ?? "",
                    artist = p?.Artist ?? "",
                    album = p?.AlbumTitle ?? "",
                    position = (long)tl.Position.TotalMilliseconds,
                    duration = (long)(tl.EndTime - tl.StartTime).TotalMilliseconds,
                };
            }
            var json = JsonSerializer.Serialize(state);
            // Spotify only updates the timeline on state changes, so this resends rarely
            if (json != last) { await Send(state); last = json; }
            await Task.Delay(1000);
        }
    }
}
