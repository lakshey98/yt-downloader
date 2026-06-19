import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { Download, Loader2, Video, CheckCircle2, AlertCircle, Clock, Zap, List } from 'lucide-react';

interface VideoEntry {
  id: string;
  title: string;
  url: string;
  duration: number;
  thumbnail: string;
  status: 'pending' | 'downloading' | 'merging' | 'converting' | 'finished' | 'error';
  progress: number;
  speed: string;
  eta: string;
  selected: boolean;
  error?: string;
  downloadUrl?: string;
}

interface VideoInfo {
  title: string;
  thumbnail: string;
  duration: number;
  is_playlist: boolean;
  entries: VideoEntry[];
  formats: any[];
}

// Helper functions for dynamic host resolution
const getApiUrl = () => {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  if (window.location.port === '8830') {
    return 'http://127.0.0.1:8829';
  }
  return window.location.origin;
};

const getWsUrl = () => {
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL;
  }
  if (window.location.port === '8830') {
    return 'ws://127.0.0.1:8829';
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}`;
};

function App() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [formatType, setFormatType] = useState('mp4');
  const [quality, setQuality] = useState('best');
  const [audioQuality, setAudioQuality] = useState('320');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backendStatus, setBackendStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  const [queue, setQueue] = useState<VideoEntry[]>([]);

  // Diagnostics and self-sufficiency states
  const [systemStatus, setSystemStatus] = useState({
    yt_dlp_version: '',
    ffmpeg: 'checking',
    storage_dir: '',
    public_mode: false
  });
  const [updatingEngine, setUpdatingEngine] = useState(false);
  const [installingFfmpeg, setInstallingFfmpeg] = useState(false);

  // PREMIUM FEATURE TOGGLES
  const [useGpu, setUseGpu] = useState(true);
  const [useSubtitles, setUseSubtitles] = useState(true);
  const [splitChapters, setSplitChapters] = useState(false);

  const ws = useRef<WebSocket | null>(null);

  // 1. Backend Status & Diagnostics Check
  const checkStatus = async () => {
    try {
      const response = await axios.get(`${getApiUrl()}/api/system-status`);
      setSystemStatus({
        yt_dlp_version: response.data.yt_dlp_version,
        ffmpeg: response.data.ffmpeg,
        storage_dir: response.data.storage_dir,
        public_mode: response.data.public_mode || false
      });
      setBackendStatus('online');
    } catch {
      setBackendStatus('offline');
      setSystemStatus(prev => ({ ...prev, ffmpeg: 'checking', public_mode: false }));
    }
  };

  useEffect(() => {
    checkStatus();
    const interval = setInterval(checkStatus, 5000);
    return () => clearInterval(interval);
  }, []);

  // 2. Auto-reset Downloading State
  useEffect(() => {
    if (downloading && queue.length > 0) {
      const selectedItems = queue.filter(i => i.selected);
      const allDone = selectedItems.every(i => i.status === 'finished' || i.status === 'error');
      if (allDone && selectedItems.length > 0) {
        // Wait 3 seconds so user can see the 100% completion before resetting the button
        const timer = setTimeout(() => {
          setDownloading(false);
        }, 3000);
        return () => clearTimeout(timer);
      }
    }
  }, [queue, downloading]);

  const fetchInfo = async () => {
    if (!url) return;
    setLoading(true);
    setError(null);
    setInfo(null);
    setQueue([]);
    try {
      const response = await axios.get(`${getApiUrl()}/api/info?url=${encodeURIComponent(url)}`);
      const data = response.data;
      if (data.is_playlist) {
        data.entries = data.entries.map((e: any) => ({
          ...e,
          status: 'pending',
          progress: 0,
          speed: '0 KB/s',
          eta: '00:00',
          selected: true
        }));
      } else {
        data.entries = [{
          id: 'single',
          title: data.title,
          url: url,
          duration: data.duration,
          thumbnail: data.thumbnail,
          status: 'pending',
          progress: 0,
          speed: '0 KB/s',
          eta: '00:00',
          selected: true
        }];
      }
      setInfo(data);
      setQueue(data.entries);
    } catch (err: any) {
      console.error(err);
      const errMsg = err.response?.data?.detail || err.message || 'Failed to fetch information';
      setError(`${errMsg}. (If this link doesn't work, try updating the engine via Diagnostics above)`);
    } finally {
      setLoading(false);
    }
  };

  const startBatchDownload = () => {
    const toDownload = queue.filter(i => i.selected);
    if (!toDownload.length) return;
    
    // Clear old errors before starting
    setQueue(prev => prev.map(item => ({ ...item, error: undefined })));
    setDownloading(true);

    ws.current = new WebSocket(`${getWsUrl()}/ws/download`);

    ws.current.onopen = () => {
      ws.current?.send(JSON.stringify({
        type: 'start_batch',
        items: toDownload.map(i => ({ id: i.id, url: i.url })),
        params: {
          format_type: formatType,
          quality,
          audio_quality: audioQuality,
          is_playlist: info?.is_playlist,
          playlist_title: info?.title,
          use_gpu: useGpu,
          use_subtitles: useSubtitles,
          split_chapters: splitChapters
        }
      }));
    };

    ws.current.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.status === 'finished' && data.download_url) {
        try {
          const downloadUrl = `${getApiUrl()}${data.download_url}`;
          const link = document.createElement('a');
          link.href = downloadUrl;
          link.setAttribute('download', '');
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
        } catch (err) {
          console.error("Auto-download failed:", err);
        }
      }
      setQueue(prev => prev.map(item => {
        // Match by video_id or if it's the only item in a single download
        if (item.id === data.video_id || (item.id === 'single' && prev.length === 1)) {
          return {
            ...item,
            status: data.status,
            progress: data.progress ?? item.progress,
            speed: data.speed ?? item.speed,
            eta: data.eta ?? item.eta,
            downloadUrl: data.download_url ?? item.downloadUrl,
            error: data.status === 'error' ? data.message : item.error
          };
        }
        return item;
      }));
    };

    ws.current.onclose = () => {
      console.log('WS Connection Closed');
    };
  };

  const retryItem = (id: string) => {
    const item = queue.find(i => i.id === id);
    if (!item) return;

    setQueue(prev => prev.map(i => 
      i.id === id ? { ...i, status: 'pending', progress: 0, error: undefined } : i
    ));

    if (!ws.current || ws.current.readyState !== WebSocket.OPEN) {
      // If WS is closed, just restart the whole process for the single item
      setDownloading(true);
      ws.current = new WebSocket(`${getWsUrl()}/ws/download`);
      ws.current.onopen = () => {
        ws.current?.send(JSON.stringify({
          type: 'start_batch',
          items: [{ id: item.id, url: item.url }],
          params: {
            format_type: formatType,
            quality,
            audio_quality: audioQuality,
            is_playlist: info?.is_playlist,
            playlist_title: info?.title,
            use_gpu: useGpu,
            use_subtitles: useSubtitles,
            split_chapters: splitChapters
          }
        }));
      };
      ws.current.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.status === 'finished' && data.download_url) {
          try {
            const downloadUrl = `${getApiUrl()}${data.download_url}`;
            const link = document.createElement('a');
            link.href = downloadUrl;
            link.setAttribute('download', '');
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
          } catch (err) {
            console.error("Auto-download failed during retry:", err);
          }
        }
        setQueue(prev => prev.map(q => {
          if (q.id === data.video_id || (q.id === 'single' && prev.length === 1)) {
            return {
              ...q,
              status: data.status,
              progress: data.progress ?? q.progress,
              speed: data.speed ?? q.speed,
              eta: data.eta ?? q.eta,
              downloadUrl: data.download_url ?? q.downloadUrl,
              error: data.status === 'error' ? data.message : q.error
            };
          }
          return q;
        }));
      };
    } else {
      ws.current.send(JSON.stringify({
        type: 'start_batch',
        items: [{ id: item.id, url: item.url }],
        params: {
          format_type: formatType,
          quality,
          audio_quality: audioQuality,
          is_playlist: info?.is_playlist,
          playlist_title: info?.title,
          use_gpu: useGpu,
          use_subtitles: useSubtitles,
          split_chapters: splitChapters
        }
      }));
    }
  };

  const toggleSelect = (id: string) => {
    if (downloading) return;
    setQueue(prev => prev.map(item => 
      item.id === id ? { ...item, selected: !item.selected } : item
    ));
  };

  const toggleAll = (select: boolean) => {
    if (downloading) return;
    setQueue(prev => prev.map(item => ({ ...item, selected: select })));
  };

  const formatDuration = (seconds: number) => {
    if (!seconds) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const handleUpdateEngine = async () => {
    setUpdatingEngine(true);
    setError(null);
    try {
      const response = await axios.post(`${getApiUrl()}/api/update-engine`);
      alert(`Success: ${response.data.message}`);
      await checkStatus();
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Failed to update engine. Ensure you have internet.');
    } finally {
      setUpdatingEngine(false);
    }
  };

  const handleInstallFfmpeg = async () => {
    setInstallingFfmpeg(true);
    setError(null);
    try {
      const response = await axios.post(`${getApiUrl()}/api/install-ffmpeg`);
      alert(`Success: ${response.data.message}`);
      await checkStatus();
    } catch (err: any) {
      setError(err.response?.data?.detail || err.message || 'Failed to install FFmpeg. Ensure write permissions and internet.');
    } finally {
      setInstallingFfmpeg(false);
    }
  };

  return (
    <div className="container">
      <header>
        <h1>YTSave <span>Pro</span></h1>
        <p>Ultra High Quality Local Downloader</p>
        <div className="status-bar">
          <div className="status-dot" style={{ color: backendStatus === 'online' ? 'var(--success)' : 'var(--error)' }} />
          <span style={{ fontSize: '0.8rem', fontWeight: 700 }}>SYSTEM: {backendStatus.toUpperCase()}</span>
        </div>
      </header>

      {/* Diagnostics Panel */}
      <div className="diagnostics-panel">
        <div className="diagnostics-header">
          <h3><Zap size={16} /> SYSTEM DIAGNOSTICS</h3>
          <span style={{ fontSize: '0.75rem', fontWeight: 700, color: backendStatus === 'online' ? 'var(--success)' : 'var(--error)' }}>
            STATUS: {backendStatus.toUpperCase()}
          </span>
        </div>
        <div className="diagnostics-grid">
          <div className="diagnostics-item">
            <span>yt-dlp Engine</span>
            <b>{systemStatus.yt_dlp_version || 'Checking...'}</b>
          </div>
          <div className="diagnostics-item">
            <span>FFmpeg Merger</span>
            <b style={{ color: systemStatus.ffmpeg === 'installed' ? 'var(--success)' : systemStatus.ffmpeg === 'missing' ? 'var(--error)' : 'inherit' }}>
              {systemStatus.ffmpeg.toUpperCase()}
            </b>
          </div>
          {!systemStatus.public_mode && (
            <div className="diagnostics-item">
              <span>Storage Path</span>
              <b style={{ fontSize: '0.75rem', wordBreak: 'break-all' }}>{systemStatus.storage_dir || 'Checking...'}</b>
            </div>
          )}
        </div>
        {!systemStatus.public_mode && (
          <div className="diagnostics-actions">
            <button className="diag-btn" onClick={handleUpdateEngine} disabled={updatingEngine || backendStatus !== 'online'}>
              {updatingEngine ? <Loader2 className="animate-spin" size={12} /> : <Zap size={12} />}
              UPDATE ENGINE
            </button>
            {systemStatus.ffmpeg === 'missing' && (
              <button className="diag-btn primary-action" onClick={handleInstallFfmpeg} disabled={installingFfmpeg || backendStatus !== 'online'}>
                {installingFfmpeg ? <Loader2 className="animate-spin" size={12} /> : <Download size={12} />}
                AUTO-INSTALL FFMPEG (MERGER)
              </button>
            )}
          </div>
        )}
      </div>

      <div className="search-section">
        <input
          type="text"
          placeholder="Paste Video or Playlist Link..."
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && fetchInfo()}
        />
        <button onClick={fetchInfo} disabled={loading}>
          {loading ? <Loader2 className="animate-spin" /> : 'FETCH'}
        </button>
      </div>

      {error && (
        <div style={{ color: 'var(--error)', textAlign: 'center', marginBottom: '2rem', padding: '1rem', background: 'rgba(255,68,68,0.1)', borderRadius: '12px' }}>
          <AlertCircle size={20} style={{ verticalAlign: 'middle', marginRight: 8 }} /> {error}
        </div>
      )}

      {info && (
        <div style={{ animation: 'slideUp 0.4s ease-out' }}>
          <div className="video-card" style={{ marginBottom: '2rem' }}>
            <div className="video-card-body">
              <div className="thumbnail-container">
                <img src={info.thumbnail} alt={info.title} />
              </div>
              <div className="video-details">
                <div className="badge-row">
                  {info.is_playlist ? <div className="badge playlist"><List size={12} /> PLAYLIST</div> : <div className="badge"><Video size={12} /> VIDEO</div>}
                  <div className="badge"><Clock size={12} /> {info.is_playlist ? `${info.entries.length} Videos` : formatDuration(info.duration)}</div>
                </div>
                <h2>{info.title}</h2>
                
                <div className="controls-grid" style={{ gridTemplateColumns: '1fr' }}>
                  <div className="control-group">
                    <span className="control-label">Format</span>
                    <div className="radio-tiles">
                      {['mp4', 'mp3', 'wav'].map((f) => (
                        <React.Fragment key={f}>
                          <input type="radio" id={`f-${f}`} checked={formatType === f} onChange={() => setFormatType(f)} disabled={downloading} />
                          <label htmlFor={`f-${f}`}>{f.toUpperCase()}</label>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                  
                  <div className="control-group">
                    <span className="control-label">
                      {formatType === 'mp4' ? 'Video Quality' : 'Audio Quality'}
                    </span>
                    
                    {formatType === 'mp4' && (
                      <div className="slider-container">
                        <input 
                          type="range" 
                          min="0" 
                          max="4" 
                          value={['720p', '1080p', '1440p', '2160p', 'best'].indexOf(quality)} 
                          onChange={(e) => setQuality(['720p', '1080p', '1440p', '2160p', 'best'][parseInt(e.target.value)])}
                          disabled={downloading}
                          className="quality-slider"
                        />
                        <div className="slider-labels">
                          <span>720p (HD)</span>
                          <span style={{ color: 'var(--primary)', fontWeight: 800, fontSize: '0.95rem' }}>
                            {
                              ['720p (HD Quality)', '1080p (Full HD Quality)', '1440p (2K Ultra HD)', '2160p (4K Extreme Quality)', 'BEST (Original Source Quality)'][
                                ['720p', '1080p', '1440p', '2160p', 'best'].indexOf(quality)
                              ]
                            }
                          </span>
                          <span>Original</span>
                        </div>
                      </div>
                    )}

                    {formatType === 'mp3' && (
                      <div className="slider-container">
                        <input 
                          type="range" 
                          min="0" 
                          max="3" 
                          value={['128', '192', '256', '320'].indexOf(audioQuality)} 
                          onChange={(e) => setAudioQuality(['128', '192', '256', '320'][parseInt(e.target.value)])}
                          disabled={downloading}
                          className="quality-slider"
                        />
                        <div className="slider-labels">
                          <span>128 kbps (Good)</span>
                          <span style={{ color: 'var(--primary)', fontWeight: 800, fontSize: '0.95rem' }}>
                            {
                              ['128 kbps (Standard Quality)', '192 kbps (High Quality)', '256 kbps (Ultra High Quality)', '320 kbps (Original Studio Quality)'][
                                ['128', '192', '256', '320'].indexOf(audioQuality)
                              ]
                            }
                          </span>
                          <span>320 kbps</span>
                        </div>
                      </div>
                    )}

                    {formatType === 'wav' && (
                      <div className="slider-container">
                        <input 
                          type="range" 
                          min="0" 
                          max="0" 
                          value="0" 
                          disabled={true}
                          className="quality-slider"
                        />
                        <div className="slider-labels" style={{ justifyContent: 'center' }}>
                          <span style={{ color: 'var(--primary)', fontWeight: 800, fontSize: '0.95rem' }}>
                            Original Lossless PCM WAV (Uncompressed Master Quality)
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="control-group" style={{ marginTop: '1.5rem', padding: '1.5rem', background: 'var(--bg)', borderRadius: '16px', border: '1px solid var(--border)' }}>
                  <span className="control-label" style={{ color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Zap size={14} /> PREMIUM FEATURES
                  </span>
                  <div style={{ display: 'flex', gap: '15px', flexWrap: 'wrap', marginTop: '10px' }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: downloading ? 'default' : 'pointer', fontSize: '0.85rem' }}>
                      <input type="checkbox" checked={useGpu} onChange={(e) => setUseGpu(e.target.checked)} disabled={downloading} style={{ accentColor: 'var(--primary)' }} />
                      GPU ACCEL
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: downloading ? 'default' : 'pointer', fontSize: '0.85rem' }}>
                      <input type="checkbox" checked={useSubtitles} onChange={(e) => setUseSubtitles(e.target.checked)} disabled={downloading} style={{ accentColor: 'var(--primary)' }} />
                      SUBTITLES
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: downloading ? 'default' : 'pointer', fontSize: '0.85rem' }}>
                      <input type="checkbox" checked={splitChapters} onChange={(e) => setSplitChapters(e.target.checked)} disabled={downloading} style={{ accentColor: 'var(--primary)' }} />
                      SPLIT CHAPTERS
                    </label>
                  </div>
                </div>

                {!downloading ? (
                  <button 
                    className="action-btn" 
                    onClick={startBatchDownload}
                    disabled={queue.filter(i => i.selected).length === 0}
                  >
                    <Download size={20} /> 
                    {info.is_playlist ? `START ALL DOWNLOADS (${queue.filter(i => i.selected).length})` : 'START DOWNLOAD'}
                  </button>
                ) : (
                  <button className="action-btn" disabled style={{ opacity: 0.7, cursor: 'not-allowed' }}>
                    <Loader2 className="animate-spin" size={20} /> 
                    {queue.filter(i => i.status === 'finished' || i.status === 'error').length === queue.filter(i => i.selected).length 
                      ? 'ALL DONE!' 
                      : 'DOWNLOADING...'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><List size={20} /> DOWNLOAD QUEUE</h3>
            {info.is_playlist && !downloading && (
              <div style={{ display: 'flex', gap: '10px' }}>
                <button onClick={() => toggleAll(true)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)', padding: '4px 8px', borderRadius: '4px', fontSize: '0.7rem', cursor: 'pointer', fontWeight: 700 }}>SELECT ALL</button>
                <button onClick={() => toggleAll(false)} style={{ background: 'transparent', border: '1px solid var(--border)', color: 'var(--text)', padding: '4px 8px', borderRadius: '4px', fontSize: '0.7rem', cursor: 'pointer', fontWeight: 700 }}>DESELECT ALL</button>
              </div>
            )}
          </div>
          
          {downloading && queue.length > 0 && (
            <div className="progress-card" style={{ marginBottom: '2rem', border: '2px solid var(--primary)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '10px', fontWeight: 800 }}>
                <span>OVERALL PROGRESS</span>
                <span>{queue.filter(i => i.status === 'finished' || i.status === 'error').length} / {queue.filter(i => i.selected).length} COMPLETED</span>
              </div>
              <div className="progress-rail" style={{ height: '16px' }}>
                <div 
                  className="progress-track" 
                  style={{ 
                    width: `${(queue.filter(i => i.status === 'finished' || i.status === 'error').length / queue.filter(i => i.selected).length) * 100}%`,
                    background: 'linear-gradient(90deg, #ff0000, #ff4444)'
                  }} 
                />
              </div>
            </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {queue.map((item) => (
              <div key={item.id} className="queue-item" style={{ 
                borderLeft: `4px solid ${item.status === 'finished' ? 'var(--success)' : item.status === 'error' ? 'var(--error)' : (item.status === 'downloading' || item.status === 'merging' || item.status === 'converting') ? 'var(--primary)' : 'var(--border)'}`,
                opacity: item.selected || downloading ? 1 : 0.4,
              }}>
                <div className="queue-item-header" style={{ marginBottom: (item.status === 'downloading' || item.status === 'merging' || item.status === 'converting') ? '12px' : '0' }}>
                  <div className="queue-item-left">
                    {!downloading && (
                      <input 
                        type="checkbox" 
                        checked={item.selected} 
                        onChange={() => toggleSelect(item.id)}
                        style={{ width: '18px', height: '18px', accentColor: 'var(--primary)', cursor: 'pointer' }}
                      />
                    )}
                    <img src={item.thumbnail} style={{ width: '60px', height: '34px', borderRadius: '4px', objectFit: 'cover' }} alt="" />
                    <span className="queue-item-title">
                      {item.title}
                    </span>
                  </div>
                  <div className="queue-item-right">
                    {item.status === 'error' && (
                      <button 
                        onClick={() => retryItem(item.id)}
                        style={{ background: 'var(--primary)', color: 'white', border: 'none', padding: '4px 12px', borderRadius: '4px', fontSize: '0.7rem', cursor: 'pointer', fontWeight: 700 }}
                      >
                        RETRY
                      </button>
                    )}
                    {item.status === 'downloading' && (
                      <span style={{ fontSize: '0.8rem', color: 'var(--primary)', fontWeight: 800 }}>
                        <Zap size={12} style={{ display: 'inline', marginRight: 4 }} /> {item.speed}
                      </span>
                    )}
                    <span style={{ 
                      fontSize: '0.8rem', 
                      fontWeight: 700, 
                      color: item.status === 'finished' 
                        ? 'var(--success)' 
                        : (item.status === 'merging' || item.status === 'converting')
                        ? 'var(--warning)' 
                        : item.status === 'error' 
                        ? 'var(--error)' 
                        : 'var(--text-muted)' 
                    }}>
                      {item.status === 'merging' 
                        ? 'MERGING...' 
                        : item.status === 'converting' 
                        ? 'CONVERTING...' 
                        : item.status.toUpperCase()}
                    </span>
                    {item.status === 'finished' && item.downloadUrl && (
                      <a 
                        href={`${getApiUrl()}${item.downloadUrl}`} 
                        download
                        className="save-btn"
                        style={{
                          background: 'linear-gradient(135deg, var(--success), #2ecc71)',
                          color: '#0f0f0f',
                          textDecoration: 'none',
                          padding: '6px 12px',
                          borderRadius: '8px',
                          fontSize: '0.75rem',
                          fontWeight: 800,
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 4px 10px rgba(46, 204, 113, 0.2)',
                          transition: 'transform 0.2s, box-shadow 0.2s',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.transform = 'translateY(-1px)';
                          e.currentTarget.style.boxShadow = '0 6px 14px rgba(46, 204, 113, 0.35)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.transform = 'none';
                          e.currentTarget.style.boxShadow = '0 4px 10px rgba(46, 204, 113, 0.2)';
                        }}
                      >
                        <Download size={12} />
                        SAVE TO DEVICE
                      </a>
                    )}
                    {item.status === 'finished' && !item.downloadUrl && <CheckCircle2 size={16} color="var(--success)" />}
                    {item.status === 'error' && <AlertCircle size={16} color="var(--error)" />}
                  </div>
                </div>

                {item.error && (
                  <div style={{ color: 'var(--error)', fontSize: '0.75rem', marginTop: '8px', padding: '8px', background: 'rgba(255,68,68,0.1)', borderRadius: '8px' }}>
                    {item.error}
                  </div>
                )}

                {(item.status === 'downloading' || item.status === 'merging' || item.status === 'converting') && (
                  <div style={{ marginTop: '12px' }}>
                    <div style={{ height: '6px', background: 'var(--bg)', borderRadius: '3px', overflow: 'hidden' }}>
                      <div 
                        style={{ 
                          width: `${(item.status === 'merging' || item.status === 'converting') ? 100 : item.progress}%`, 
                          height: '100%', 
                          background: (item.status === 'merging' || item.status === 'converting') ? 'var(--warning)' : 'var(--primary)', 
                          transition: 'width 0.3s' 
                        }} 
                      />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', marginTop: '6px', color: 'var(--text-muted)' }}>
                      <span>
                        {item.status === 'merging' 
                          ? 'FINALIZING FILE (Merging)...' 
                          : item.status === 'converting' 
                          ? 'EXTRACTING AUDIO (Converting)...' 
                          : `${item.progress}%`}
                      </span>
                      {item.status === 'downloading' && <span>ETA: {item.eta}</span>}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Client-Device Download Instructions Panel */}
      <div 
        style={{
          marginTop: '3rem',
          background: 'var(--surface)',
          padding: '2rem',
          borderRadius: '24px',
          border: '1px solid var(--border)',
          boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
        }}
      >
        <h3 style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '1rem', color: 'var(--text)' }}>
          <Download size={20} color="var(--primary)" /> 
          HOW DEVICE DOWNLOADS WORK
        </h3>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginBottom: '1.2rem', lineHeight: '1.6' }}>
          YTSave Pro is a <strong>local-first</strong> application. All media processing happens on the host machine running the server. To save files to the device you are currently viewing the website on (like your phone or tablet):
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', fontSize: '0.85rem' }}>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
            <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--primary)', fontWeight: 800, padding: '4px 10px', borderRadius: '8px' }}>1</div>
            <div>
              <strong style={{ color: 'var(--text)' }}>Server-Side Processing:</strong> The host PC downloads the streams, extracts high-fidelity audio, and losslessly merges tracks using <code>yt-dlp</code> and <code>FFmpeg</code>.
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
            <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--primary)', fontWeight: 800, padding: '4px 10px', borderRadius: '8px' }}>2</div>
            <div>
              <strong style={{ color: 'var(--text)' }}>Automatic Client Download:</strong> As soon as processing is completed, YTSave Pro automatically triggers a native browser download to save the file straight to your local device (phone or PC downloads).
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
            <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--primary)', fontWeight: 800, padding: '4px 10px', borderRadius: '8px' }}>3</div>
            <div>
              <strong style={{ color: 'var(--text)' }}>Manual Fallback:</strong> If your browser blocks automatic downloads, you can always click the green <span style={{ color: 'var(--success)', fontWeight: 800 }}>SAVE TO DEVICE</span> button that appears in the queue item.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
