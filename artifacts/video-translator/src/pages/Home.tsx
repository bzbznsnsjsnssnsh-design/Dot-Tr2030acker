import React, { useState, useRef, useEffect, useCallback } from 'react';
import YouTube from 'react-youtube';
import { Play, Square, Youtube, Volume2, Loader2, CheckCircle2, Cookie, ChevronDown, ChevronUp, Trash2, Globe, Gauge, ChevronLeft, ChevronRight, Key } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { useToast } from '@/hooks/use-toast';
import { useGetTtsModels } from '@workspace/api-client-react';
import { useYoutubeUrl } from '@/hooks/use-youtube-url';
import { PipelineBar } from '@/components/pipeline-bar';

import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { Slider } from '@/components/ui/slider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const SEGMENT = 60;
const POLL_MS = 1500;
const MAX_RETRIES = 2;

type TranslationEngine = 'openai' | 'google' | 'pollinations';

interface SegJob {
  jobId: string;
  status: 'processing' | 'completed' | 'failed';
  audioUrl: string | null;
  suggestedRate: number;
  videoSlowdown: number;
  progress: string;
  translation?: string;
}

function fmt(s: number) {
  const m = Math.floor(s / 60);
  const ss = Math.floor(s % 60);
  return `${m}:${String(ss).padStart(2, '0')}`;
}

function segLabel(k: number) {
  return `${fmt(k)} – ${fmt(k + SEGMENT)}`;
}

async function postProcess(
  videoUrl: string,
  startTime: number,
  voice: string,
  translationEngine: TranslationEngine,
  forceAudioExtraction: boolean
): Promise<string> {
  const r = await fetch('/api/translate/process', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ videoUrl, startTime, voice, translationEngine, forceAudioExtraction }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || 'فشل الطلب');
  return d.jobId as string;
}

async function fetchStatus(jobId: string) {
  const r = await fetch(`/api/translate/status/${jobId}`);
  return r.json();
}

interface CookieValidation {
  status: 'working' | 'expired' | 'invalid' | 'incomplete';
  hasPSID: boolean;
  hasYouTube: boolean;
  hasGemini: boolean;
  message: string;
}

interface GeminiKeyValidation {
  status: 'valid' | 'invalid' | 'missing';
  message: string;
}

async function fetchCookiesStatus(): Promise<CookieValidation> {
  try {
    const r = await fetch('/api/translate/cookies/status');
    return await r.json();
  } catch {
    return { status: 'invalid', hasPSID: false, hasYouTube: false, hasGemini: false, message: 'فشل التحقق' };
  }
}

async function fetchGeminiKeyStatus(): Promise<GeminiKeyValidation> {
  try {
    const r = await fetch('/api/translate/gemini-key/status');
    return await r.json();
  } catch {
    return { status: 'missing', message: 'فشل التحقق' };
  }
}

async function postCookies(content: string): Promise<{ success: boolean; message: string }> {
  const r = await fetch('/api/translate/cookies', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cookies: content }),
  });
  const d = await r.json();
  if (!r.ok) return { success: false, message: d.error || 'فشل الحفظ' };
  return { success: true, message: d.message };
}

async function postGeminiKey(key: string): Promise<{ success: boolean; message: string }> {
  const r = await fetch('/api/translate/gemini-key', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  });
  const d = await r.json();
  if (!r.ok) return { success: false, message: d.error || 'فشل الحفظ' };
  return { success: true, message: d.message };
}

async function deleteCookiesReq(): Promise<void> {
  await fetch('/api/translate/cookies', { method: 'DELETE' });
}

async function deleteGeminiKeyReq(): Promise<void> {
  await fetch('/api/translate/gemini-key', { method: 'DELETE' });
}

const TRANSLATION_ENGINES: { value: TranslationEngine; label: string; description: string }[] = [
  { value: 'openai', label: 'Gemini AI', description: 'ترجمة احترافية باستخدام Gemini' },
];

export default function Home() {
  const { toast } = useToast();
  const { url, setUrl, videoId, isValid } = useYoutubeUrl();

  const ytRef = useRef<any>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const jobsRef = useRef<Map<number, SegJob>>(new Map());
  const activeSegRef = useRef<number>(-1);
  const isRunningRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const playingSegRef = useRef<number>(-1);
  const finishedSegRef = useRef<number>(-1);
  const waitingRef = useRef(false);
  const kickCountRef = useRef<Map<number, number>>(new Map());
  const lastRetryRef = useRef<Map<number, number>>(new Map());

  const [jobs, setJobs] = useState<Map<number, SegJob>>(new Map());
  const [activeSeg, setActiveSeg] = useState<number>(-1);
  const [processingProgress, setProcessingProgress] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [ytReady, setYtReady] = useState(false);
  const [duration, setDuration] = useState(0);
  const [selectedVoice, setSelectedVoice] = useState('');
  const [selectedEngine, setSelectedEngine] = useState<TranslationEngine>('openai');
  const [hasStarted, setHasStarted] = useState(false);
  const [isWaitingForProcess, setIsWaitingForProcess] = useState(false);
  const [manualSpeed, setManualSpeed] = useState<number>(1.0);
  const [forceAudioExtraction, setForceAudioExtraction] = useState(false);

  const [showCookies, setShowCookies] = useState(false);
  const [cookieText, setCookieText] = useState('');
  const [cookieStatus, setCookieStatus] = useState<CookieValidation | null>(null);
  const [cookiesSaving, setCookiesSaving] = useState(false);
  const [currentSentence, setCurrentSentence] = useState('');

  const [geminiKey, setGeminiKey] = useState('');
  const [geminiKeyStatus, setGeminiKeyStatus] = useState<GeminiKeyValidation | null>(null);
  const [geminiKeySaving, setGeminiKeySaving] = useState(false);

  const { data: modelsData } = useGetTtsModels();

  useEffect(() => {
    fetchCookiesStatus().then(setCookieStatus);
    fetchGeminiKeyStatus().then(setGeminiKeyStatus);
  }, []);

  useEffect(() => {
    if (modelsData?.voices?.length && !selectedVoice) {
      setSelectedVoice(modelsData.voices[0].id);
    }
  }, [modelsData, selectedVoice]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = manualSpeed;
    }
  }, [manualSpeed]);

  const syncJobs = useCallback(() => {
    setJobs(new Map(jobsRef.current));
  }, []);

  const pollJob = useCallback(async (seg: number, jobId: string) => {
    while (true) {
      await new Promise(r => setTimeout(r, POLL_MS));
      try {
        const status = await fetchStatus(jobId);
        jobsRef.current.set(seg, {
          jobId,
          status: status.status,
          audioUrl: status.audioUrl,
          suggestedRate: status.suggestedRate ?? 1.0,
          videoSlowdown: status.videoSlowdown ?? 1.0,
          progress: status.progress,
          translation: status.translation,
        });
        syncJobs();
        if (seg === activeSegRef.current) {
          setProcessingProgress(status.progress || '');
        }
        if (status.status === 'completed' || status.status === 'failed') break;
      } catch {
        break;
      }
    }
  }, [syncJobs]);

  const startSegJob = useCallback(async (seg: number, force = false) => {
    const count = kickCountRef.current.get(seg) ?? 0;
    if (!force && count > 0) return;
    if (count >= MAX_RETRIES + 1) return;

    kickCountRef.current.set(seg, count + 1);
    lastRetryRef.current.set(seg, Date.now());

    jobsRef.current.set(seg, {
      jobId: '',
      status: 'processing',
      audioUrl: null,
      suggestedRate: 1.0,
      videoSlowdown: 1.0,
      progress: '⏳ جاري التحضير...',
    });
    syncJobs();

    try {
      const jobId = await postProcess(url, seg, selectedVoice, selectedEngine, forceAudioExtraction);
      const entry = jobsRef.current.get(seg);
      if (entry) {
        entry.jobId = jobId;
        jobsRef.current.set(seg, entry);
      }
      pollJob(seg, jobId);
    } catch {
      jobsRef.current.set(seg, {
        jobId: '',
        status: 'failed',
        audioUrl: null,
        suggestedRate: 1.0,
        videoSlowdown: 1.0,
        progress: '❌ فشل الاتصال بالخادم',
      });
      syncJobs();
    }
  }, [url, selectedVoice, selectedEngine, forceAudioExtraction, pollJob, syncJobs]);

  const handleYtReady = (e: any) => {
    ytRef.current = e.target;
    setYtReady(true);
    const dur = e.target.getDuration();
    if (dur > 0) setDuration(dur);
  };

  const handleYtStateChange = (e: any) => {
    const YT = (window as any).YT;
    if (!YT) return;
    if (e.data === YT.PlayerState.ENDED) {
      setIsPlaying(false);
      if (audioRef.current) audioRef.current.pause();
    } else if (e.data === YT.PlayerState.PAUSED) {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    } else if (e.data === YT.PlayerState.PLAYING) {
      if (audioRef.current && audioRef.current.src && audioRef.current.paused && !audioRef.current.ended) {
        audioRef.current.play().catch(() => {});
      }
    }
  };

  const playAudioForSeg = useCallback((seg: number, job: SegJob, currentVideoTime: number = seg) => {
    if (!audioRef.current || !job.audioUrl) return;
    if (playingSegRef.current === seg || finishedSegRef.current === seg) return;
    playingSegRef.current = seg;
    const audio = audioRef.current;
    audio.playbackRate = manualSpeed;

    setCurrentSentence(job.translation || '');

    audio.onended = () => {
      finishedSegRef.current = seg;
      setCurrentSentence('');
      if (ytRef.current) {
        ytRef.current.setPlaybackRate(1.0);
      }
    };

    const offsetInSeg = Math.max(0, currentVideoTime - seg);
    const audioOffset = offsetInSeg * (job.suggestedRate || 1.0);

    if (ytRef.current && job.videoSlowdown && job.videoSlowdown > 1.0) {
      ytRef.current.setPlaybackRate(Math.max(0.25, 1.0 / job.videoSlowdown));
    } else if (ytRef.current) {
      ytRef.current.setPlaybackRate(1.0);
    }

    audio.src = job.audioUrl;
    if (audioOffset > 0.5) {
      audio.addEventListener('loadedmetadata', () => {
        audio.currentTime = Math.min(audioOffset, (audio.duration || 999) - 0.2);
        audio.play().catch(() => {});
      }, { once: true });
    } else {
      audio.play().catch(() => {});
    }
  }, [manualSpeed]);

  const seekToSegment = (offset: number) => {
    if (!ytRef.current) return;
    const currentTime = ytRef.current.getCurrentTime();
    const newTime = Math.max(0, Math.floor(currentTime / SEGMENT) * SEGMENT + (offset * SEGMENT));
    playingSegRef.current = -1;
    finishedSegRef.current = -1;
    if (audioRef.current) audioRef.current.pause();
    ytRef.current.seekTo(newTime, true);
  };

  const startTranslation = useCallback(async () => {
    if (!ytRef.current || !isValid || !selectedVoice) return;

    stopRequestedRef.current = false;
    isRunningRef.current = true;
    waitingRef.current = false;
    setIsRunning(true);
    setHasStarted(true);
    setIsWaitingForProcess(false);
    jobsRef.current.clear();
    kickCountRef.current.clear();
    lastRetryRef.current.clear();
    syncJobs();

    const dur = ytRef.current.getDuration() || duration;

    const runLoop = async () => {
      while (!stopRequestedRef.current) {
        const currentTime = ytRef.current?.getCurrentTime() ?? 0;
        const seg = Math.floor(currentTime / SEGMENT) * SEGMENT;

        if (seg !== activeSegRef.current) {
          activeSegRef.current = seg;
          setActiveSeg(seg);
          setProcessingProgress('');
        }

        const currentJob = jobsRef.current.get(seg);

        if (!currentJob) {
          startSegJob(seg);
        } else if (currentJob.status === 'failed') {
          const count = kickCountRef.current.get(seg) ?? 0;
          const lastRetry = lastRetryRef.current.get(seg) ?? 0;
          const cooldown = 5000;
          if (count <= MAX_RETRIES && Date.now() - lastRetry > cooldown) {
            startSegJob(seg, true);
          }
        }

        const nextSeg = seg + SEGMENT;
        if (nextSeg < dur && !kickCountRef.current.has(nextSeg)) {
          startSegJob(nextSeg);
        }

        const freshJob = jobsRef.current.get(seg);

        if (!freshJob || freshJob.status === 'processing') {
          if (!waitingRef.current) {
            waitingRef.current = true;
            setIsWaitingForProcess(true);
            ytRef.current?.pauseVideo();
          }
          if (freshJob?.progress) setProcessingProgress(freshJob.progress);
        } else if (freshJob.status === 'completed') {
          if (waitingRef.current) {
            waitingRef.current = false;
            setIsWaitingForProcess(false);
            ytRef.current?.playVideo();
            setIsPlaying(true);
          }
          playAudioForSeg(seg, freshJob);
        } else if (freshJob.status === 'failed') {
          const count = kickCountRef.current.get(seg) ?? 0;
          if (count > MAX_RETRIES) {
            if (waitingRef.current) {
              waitingRef.current = false;
              setIsWaitingForProcess(false);
              ytRef.current?.playVideo();
              setIsPlaying(true);
            }
          }
        }

        await new Promise(r => setTimeout(r, 500));
      }

      isRunningRef.current = false;
      setIsRunning(false);
      setIsWaitingForProcess(false);
      waitingRef.current = false;
    };

    runLoop();
  }, [isValid, selectedVoice, selectedEngine, url, duration, syncJobs, startSegJob, playAudioForSeg]);

  const stopTranslation = useCallback(() => {
    stopRequestedRef.current = true;
    isRunningRef.current = false;
    waitingRef.current = false;
    setIsRunning(false);
    setIsWaitingForProcess(false);

    if (ytRef.current) ytRef.current.pauseVideo();
    if (audioRef.current) audioRef.current.pause();
    setIsPlaying(false);
    activeSegRef.current = -1;
    setActiveSeg(-1);
  }, []);

  const handleSaveCookies = async () => {
    if (!cookieText.trim()) return;
    setCookiesSaving(true);
    const result = await postCookies(cookieText.trim());
    setCookiesSaving(false);
    if (result.success) {
      toast({ title: result.message });
      const status = await fetchCookiesStatus();
      setCookieStatus(status);
      setCookieText('');
    } else {
      toast({ title: 'خطأ', description: result.message, variant: 'destructive' });
    }
  };

  const handleDeleteCookies = async () => {
    await deleteCookiesReq();
    setCookieStatus(null);
    toast({ title: 'تم حذف الكوكيز' });
  };

  const handleSaveGeminiKey = async () => {
    if (!geminiKey.trim()) return;
    setGeminiKeySaving(true);
    const result = await postGeminiKey(geminiKey.trim());
    setGeminiKeySaving(false);
    if (result.success) {
      toast({ title: result.message });
      const status = await fetchGeminiKeyStatus();
      setGeminiKeyStatus(status);
      setGeminiKey('');
    } else {
      toast({ title: 'خطأ', description: result.message, variant: 'destructive' });
    }
  };

  const handleDeleteGeminiKey = async () => {
    await deleteGeminiKeyReq();
    setGeminiKeyStatus(null);
    toast({ title: 'تم حذف مفتاح Gemini API' });
  };

  const activeJob = activeSeg >= 0 ? jobs.get(activeSeg) : undefined;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-6 flex flex-col items-center" dir="rtl">
      <div className="w-full max-w-2xl space-y-4">

        {/* Header */}
        <div className="text-center pt-4 pb-2">
          <div className="flex items-center justify-center gap-2 mb-1">
            <Youtube className="w-6 h-6 text-red-500" />
            <h1 className="text-2xl font-bold text-white">مترجم الفيديو</h1>
          </div>
          <p className="text-slate-400 text-sm">ترجمة فورية لمقاطع يوتيوب إلى العربية</p>
        </div>

        {/* URL + Settings Card */}
        <Card className="bg-slate-900/50 border-slate-800/60 p-4 space-y-3">
          <div className="space-y-2">
            <label className="text-xs text-slate-400 font-medium">رابط يوتيوب</label>
            <Input
              placeholder="https://youtube.com/watch?v=..."
              value={url}
              onChange={e => setUrl(e.target.value)}
              className="bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500 text-left"
              dir="ltr"
            />
          </div>

          {/* Translation Engine Selection */}
          <div className="space-y-2">
            <label className="text-xs text-slate-400 font-medium flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5" />
              محرك الترجمة
            </label>
            <div className="grid grid-cols-3 gap-2">
              {TRANSLATION_ENGINES.map(engine => (
                <button
                  key={engine.value}
                  onClick={() => setSelectedEngine(engine.value)}
                  className={`p-2.5 rounded-lg border text-right transition-all text-xs ${
                    selectedEngine === engine.value
                      ? 'border-violet-500 bg-violet-500/10 text-violet-300'
                      : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  <div className="font-medium mb-0.5">{engine.label}</div>
                  <div className="text-slate-500 text-[10px] leading-tight">{engine.description}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Transcription Mode Toggle */}
          <div className="space-y-2">
            <label className="text-xs text-slate-400 font-medium flex items-center gap-1.5">
              <Volume2 className="w-3.5 h-3.5" />
              طريقة التعرف على النص
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setForceAudioExtraction(false)}
                disabled={isRunning}
                className={`p-2.5 rounded-lg border text-right transition-all ${
                  !forceAudioExtraction
                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-300'
                    : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
                } ${isRunning ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <div className="font-medium text-xs mb-0.5">⚡ ترجمات يوتيوب</div>
                <div className="text-[10px] leading-tight opacity-70">سريع (~25 ثانية)</div>
              </button>
              <button
                onClick={() => setForceAudioExtraction(true)}
                disabled={isRunning}
                className={`p-2.5 rounded-lg border text-right transition-all ${
                  forceAudioExtraction
                    ? 'border-amber-500 bg-amber-500/10 text-amber-300'
                    : 'border-slate-700 bg-slate-800/50 text-slate-400 hover:border-slate-600'
                } ${isRunning ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <div className="font-medium text-xs mb-0.5">🎙️ استخراج الصوت</div>
                <div className="text-[10px] leading-tight opacity-70">أدق (~60 ثانية)</div>
              </button>
            </div>
          </div>

          {/* Voice Selection */}
          <div className="space-y-2">
            <label className="text-xs text-slate-400 font-medium">الصوت العربي</label>
            <Select value={selectedVoice} onValueChange={setSelectedVoice}>
              <SelectTrigger className="bg-slate-800 border-slate-700 text-slate-100">
                <SelectValue placeholder="اختر الصوت..." />
              </SelectTrigger>
              <SelectContent className="bg-slate-800 border-slate-700">
                {modelsData?.voices?.map(v => (
                  <SelectItem key={v.id} value={v.id} className="text-slate-100 focus:bg-slate-700">
                    {v.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </Card>

        {/* YouTube Player */}
        {isValid && (
          <Card className="bg-slate-900/50 border-slate-800/60 overflow-hidden">
            <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
              <div className="absolute inset-0">
                <YouTube
                  videoId={videoId!}
                  onReady={handleYtReady}
                  onStateChange={handleYtStateChange}
                  opts={{
                    width: '100%',
                    height: '100%',
                    playerVars: { autoplay: 0, controls: 1, rel: 0 },
                  }}
                  className="w-full h-full"
                />
              </div>

              {/* Processing Overlay */}
              <AnimatePresence>
                {isWaitingForProcess && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 backdrop-blur-sm z-10"
                  >
                    <div className="flex flex-col items-center gap-3 text-center px-6">
                      <div className="relative">
                        <div className="w-14 h-14 rounded-full border-4 border-violet-500/30 border-t-violet-500 animate-spin" />
                        <Volume2 className="w-5 h-5 text-violet-400 absolute inset-0 m-auto" />
                      </div>
                      <div>
                        <p className="text-white font-semibold text-base">جاري معالجة الفيديو</p>
                        <p className="text-slate-300 text-sm mt-1">
                          {processingProgress || 'يتم تحضير الترجمة العربية...'}
                        </p>
                        <p className="text-slate-500 text-xs mt-1">سيبدأ الفيديو تلقائياً بعد الانتهاء</p>
                      </div>
                      <div className="flex gap-1.5">
                        {[0, 1, 2].map(i => (
                          <motion.div
                            key={i}
                            className="w-2 h-2 rounded-full bg-violet-500"
                            animate={{ scale: [1, 1.5, 1], opacity: [0.5, 1, 0.5] }}
                            transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.2 }}
                          />
                        ))}
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Sentence Display Overlay */}
            <AnimatePresence>
              {isRunning && currentSentence && (
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 10 }}
                  className="px-4 py-3 bg-black/60 border-t border-white/10"
                >
                  <p className="text-white text-center text-base font-medium leading-relaxed">
                    {currentSentence}
                  </p>
                  <div className="flex justify-center gap-4 mt-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => seekToSegment(-1)}
                      className="text-slate-300 hover:text-white hover:bg-white/10"
                    >
                      <ChevronRight className="w-4 h-4 ml-1" />
                      السابق
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => seekToSegment(1)}
                      className="text-slate-300 hover:text-white hover:bg-white/10"
                    >
                      التالي
                      <ChevronLeft className="w-4 h-4 mr-1" />
                    </Button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Speed Control Bar */}
            {isRunning && (
              <div className="px-4 py-3 bg-slate-900/80 border-t border-slate-800/50">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-1.5 text-xs text-slate-400 shrink-0">
                    <Gauge className="w-3.5 h-3.5" />
                    <span>سرعة الصوت</span>
                  </div>

                  <div className="flex-1 min-w-[80px]">
                    <Slider
                      value={[manualSpeed]}
                      min={1.0}
                      max={20.0}
                      step={0.1}
                      onValueChange={([v]) => setManualSpeed(Math.round(v * 10) / 10)}
                      className="w-full"
                    />
                  </div>

                  <span className="text-xs font-mono text-violet-400 w-12 text-left shrink-0">
                    {manualSpeed.toFixed(1)}x
                  </span>
                </div>
              </div>
            )}
          </Card>
        )}

        {/* Hidden audio element */}
        <audio ref={audioRef} className="hidden" />

        {/* Control Button */}
        {isValid && ytReady && (
          <div className="flex gap-3">
            {!isRunning ? (
              <Button
                onClick={startTranslation}
                disabled={!selectedVoice || geminiKeyStatus?.status !== 'valid'}
                className="flex-1 bg-violet-600 hover:bg-violet-500 text-white gap-2 h-11 disabled:opacity-50"
              >
                <Play className="w-4 h-4" />
                {geminiKeyStatus?.status !== 'valid' ? 'أضف مفتاح Gemini API أولاً' : 'شغّل مع الترجمة العربية'}
              </Button>
            ) : (
              <Button
                onClick={stopTranslation}
                variant="destructive"
                className="flex-1 gap-2 h-11"
              >
                <Square className="w-4 h-4" />
                إيقاف الترجمة
              </Button>
            )}
          </div>
        )}

        {/* Pipeline Progress Bar */}
        {hasStarted && activeSeg >= 0 && isWaitingForProcess && (
          <PipelineBar
            isVisible={true}
            progressText={processingProgress}
            segmentLabel={segLabel(activeSeg)}
            done={activeJob?.status === 'completed'}
          />
        )}

        {/* Segments List */}
        {jobs.size > 0 && (
          <Card className="bg-slate-900/30 border-slate-800/40 p-4">
            <h3 className="text-sm font-medium text-slate-400 mb-3">
              المقاطع ({jobs.size} مقطع)
            </h3>
            <div className="space-y-1.5 max-h-52 overflow-y-auto">
              {[...jobs.entries()].sort(([a], [b]) => a - b).map(([k, j]) => (
                <div
                  key={k}
                  className={`flex items-center justify-between px-3 py-1.5 rounded-lg text-sm transition-colors ${
                    k === activeSeg
                      ? 'bg-violet-900/30 border border-violet-700/40'
                      : j.status === 'completed'
                      ? 'bg-emerald-900/20 border border-emerald-800/30'
                      : j.status === 'failed'
                      ? 'bg-red-900/20 border border-red-800/30'
                      : 'bg-slate-800/50 border border-slate-700/30'
                  }`}
                >
                  <span className="font-mono text-slate-300 text-xs">{segLabel(k)}</span>
                  <div className="flex items-center gap-2">
                    {j.status === 'completed' && j.suggestedRate !== 1.0 && (
                      <span className="text-xs text-indigo-400">{j.suggestedRate.toFixed(2)}x</span>
                    )}
                    {k === activeSeg && j.status === 'processing' && (
                      <Loader2 className="w-3 h-3 text-violet-400 animate-spin" />
                    )}
                    <span className={`text-xs ${
                      j.status === 'completed' ? 'text-emerald-400' :
                      j.status === 'failed' ? 'text-red-400' : 'text-yellow-400'
                    }`}>
                      {j.status === 'completed' ? '✅' : j.status === 'failed' ? '❌' : '⏳'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Settings Panel: Gemini Key + Cookies */}
        <Card className="bg-slate-900/30 border-slate-800/40">
          <button
            onClick={() => setShowCookies(!showCookies)}
            className="w-full flex items-center justify-between px-4 py-3 text-sm text-slate-400 hover:text-slate-300 transition-colors"
          >
            <div className="flex items-center gap-2 flex-wrap">
              <Key className="w-4 h-4" />
              <span>Gemini API والكوكيز</span>
              {geminiKeyStatus?.status === 'valid' && (
                <span className="text-xs px-2 py-0.5 rounded-full text-emerald-400 bg-emerald-900/30">
                  Gemini ✅
                </span>
              )}
              {geminiKeyStatus?.status === 'missing' && (
                <span className="text-xs px-2 py-0.5 rounded-full text-amber-400 bg-amber-900/30">
                  يلزم مفتاح Gemini
                </span>
              )}
              {cookieStatus?.status === 'working' && (
                <span className="text-xs px-2 py-0.5 rounded-full text-emerald-400 bg-emerald-900/30">
                  كوكيز ✅
                </span>
              )}
            </div>
            {showCookies ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>

          <AnimatePresence>
            {showCookies && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                <div className="px-4 pb-4 space-y-4 border-t border-slate-800/50 pt-3">

                  {/* Gemini API Key Section */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                        <Key className="w-3.5 h-3.5 text-violet-400" />
                        مفتاح Gemini API
                        <span className="text-[10px] text-slate-500">(مطلوب للترجمة)</span>
                      </label>
                      {geminiKeyStatus && (
                        <span className={`text-[10px] px-2 py-0.5 rounded-full ${
                          geminiKeyStatus.status === 'valid' ? 'text-emerald-400 bg-emerald-900/30' :
                          geminiKeyStatus.status === 'missing' ? 'text-amber-400 bg-amber-900/30' :
                          'text-red-400 bg-red-900/30'
                        }`}>
                          {geminiKeyStatus.message}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      احصل على مفتاح مجاني من{' '}
                      <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noopener noreferrer" className="text-violet-400 hover:underline" dir="ltr">
                        aistudio.google.com
                      </a>
                    </p>
                    <Input
                      placeholder="AIza..."
                      value={geminiKey}
                      onChange={e => setGeminiKey(e.target.value)}
                      type="password"
                      className="bg-slate-800 border-slate-700 text-slate-100 placeholder:text-slate-500 text-left font-mono text-sm"
                      dir="ltr"
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={handleSaveGeminiKey}
                        disabled={geminiKeySaving || !geminiKey.trim()}
                        className="bg-violet-600 hover:bg-violet-500 text-white gap-1.5"
                      >
                        {geminiKeySaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        حفظ والتحقق
                      </Button>
                      {geminiKeyStatus?.status === 'valid' && (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={handleDeleteGeminiKey}
                          className="gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          حذف
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="border-t border-slate-800/50" />

                  {/* Cookies Section */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                        <Cookie className="w-3.5 h-3.5 text-amber-400" />
                        كوكيز Google / يوتيوب
                        <span className="text-[10px] text-slate-500">(اختياري - لتجاوز bot detection)</span>
                      </label>
                      {cookieStatus && (
                        <span className={`text-[10px] px-2 py-0.5 rounded-full ${
                          cookieStatus.status === 'working' ? 'text-emerald-400 bg-emerald-900/30' :
                          cookieStatus.status === 'expired' ? 'text-amber-400 bg-amber-900/30' :
                          'text-red-400 bg-red-900/30'
                        }`}>
                          {cookieStatus.message}
                        </span>
                      )}
                    </div>
                    {cookieStatus?.status === 'working' && (
                      <div className="text-[10px] text-slate-500 flex gap-3">
                        {cookieStatus.hasGemini && <span className="text-emerald-500">✓ جوجل/جيميناي</span>}
                        {cookieStatus.hasYouTube && <span className="text-emerald-500">✓ يوتيوب</span>}
                        {cookieStatus.hasPSID && <span className="text-emerald-500">✓ PSID</span>}
                      </div>
                    )}
                    <Textarea
                      placeholder="الصق محتوى ملف كوكيز Netscape هنا (Netscape HTTP Cookie File)..."
                      value={cookieText}
                      onChange={e => setCookieText(e.target.value)}
                      className="bg-slate-800 border-slate-700 text-slate-300 text-xs font-mono h-28 resize-none"
                      dir="ltr"
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={handleSaveCookies}
                        disabled={cookiesSaving || !cookieText.trim()}
                        className="bg-amber-600 hover:bg-amber-500 text-white gap-1.5"
                      >
                        {cookiesSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        حفظ الكوكيز
                      </Button>
                      {cookieStatus?.status === 'working' && (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={handleDeleteCookies}
                          className="gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          حذف
                        </Button>
                      )}
                    </div>
                  </div>

                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </Card>

        {/* Info */}
        {!isValid && (
          <Card className="bg-slate-900/30 border-slate-800/40 p-4">
            <h3 className="text-sm font-semibold text-slate-300 mb-2">كيفية الاستخدام</h3>
            <ol className="space-y-1 text-xs text-slate-500 list-decimal list-inside">
              <li>أضف مفتاح Gemini API في الإعدادات أدناه (مجاني من Google AI Studio)</li>
              <li>أضف كوكيز Google/يوتيوب (اختياري - لتجاوز قيود يوتيوب)</li>
              <li>أدخل رابط يوتيوب للفيديو</li>
              <li>اختر الصوت العربي المفضل</li>
              <li>اضغط "شغّل مع الترجمة العربية"</li>
            </ol>
          </Card>
        )}

      </div>
    </div>
  );
}
