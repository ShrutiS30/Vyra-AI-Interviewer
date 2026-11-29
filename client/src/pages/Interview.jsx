import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { db, isFirebaseConfigured } from '../firebase';
import AudioWave from '../components/AudioWave';
import ProgressBar from '../components/ProgressBar';
import CompanyLogo from '../components/CompanyLogo';
import InterviewerAvatar from '../components/InterviewerAvatar';
import {
  Mic, MicOff, SkipForward, Volume2, VolumeX,
  Clock, ChevronRight, Loader2, AlertCircle, Sun, Moon
} from 'lucide-react';

export default function Interview() {
  const { state } = useLocation();
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const { isDark, toggleTheme } = useTheme();

  const { company, round, resumeText, experienceLevel } = state || {};
  const experienceLevelId = experienceLevel?.id || 'sde-1';
  const isDsaRound = round?.id === 'DSA';

  const [questions, setQuestions] = useState([]);
  const [questionTypes, setQuestionTypes] = useState([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState([]);
  const [codeAnswers, setCodeAnswers] = useState([]);
  const [codeLanguages, setCodeLanguages] = useState([]);
  const [testCasesByQuestion, setTestCasesByQuestion] = useState([]);
  const [testCasesLoading, setTestCasesLoading] = useState(false);
  const [testCasesError, setTestCasesError] = useState('');
  const [testCaseRetry, setTestCaseRetry] = useState(0);
  const [currentAnswer, setCurrentAnswer] = useState('');
  const [answerValidationError, setAnswerValidationError] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState('');
  const [timer, setTimer] = useState(120); // 2 min per question
  const [timerActive, setTimerActive] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [tabWarning, setTabWarning] = useState(false);
  const [preCheckDone, setPreCheckDone] = useState(false);
  const [warnings, setWarnings] = useState(0);
  const [warningMessage, setWarningMessage] = useState('');
  const [monitorStatus, setMonitorStatus] = useState('');
  const [monitorError, setMonitorError] = useState('');
  const [deviceDetectionStatus, setDeviceDetectionStatus] = useState('Waiting for camera...');
  const videoRef = useRef(null);
  const [micError, setMicError] = useState('');
  const [isTranscribing, setIsTranscribing] = useState(false);

  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioContextRef = useRef(null);
  const audioChunksRef = useRef([]);
  const timerRef = useRef(null);
  const isRecordingRef = useRef(false);
  const accumulatedTranscriptRef = useRef('');
  const questionsRef = useRef(questions);
  const answersRef = useRef(answers);
  const codeAnswersRef = useRef(codeAnswers);
  const codeLanguagesRef = useRef(codeLanguages);
  const testCasesByQuestionRef = useRef(testCasesByQuestion);
  const currentAnswerRef = useRef(currentAnswer);
  const currentIdxRef = useRef(currentIdx);
  const isSpeakingRef = useRef(false);
  const audioMonitoringIgnoreUntilRef = useRef(0);
  const permissionPromptCountRef = useRef(0);
  const permissionPromptIgnoreUntilRef = useRef(0);
  const evaluatingRef = useRef(false);
  const warningsRef = useRef(0);
  const submissionStartedRef = useRef(false);
  const violationCooldownsRef = useRef({});

  questionsRef.current = questions;
  answersRef.current = answers;
  codeAnswersRef.current = codeAnswers;
  codeLanguagesRef.current = codeLanguages;
  testCasesByQuestionRef.current = testCasesByQuestion;
  currentAnswerRef.current = currentAnswer;
  currentIdxRef.current = currentIdx;
  evaluatingRef.current = evaluating;

  function recordViolation(reason, source) {
    if (!questionsRef.current.length || submissionStartedRef.current || evaluatingRef.current) return;

    const now = Date.now();
    const lastViolation = violationCooldownsRef.current[source] || 0;
    if (now - lastViolation < 1500) return;
    violationCooldownsRef.current[source] = now;

    const nextWarning = warningsRef.current + 1;
    warningsRef.current = nextWarning;
    setWarnings(nextWarning);
    setTabWarning(true);

    if (nextWarning >= 3) {
      setWarningMessage(`Warning 3 of 3: ${reason}. Submitting your interview...`);
      void submitForViolation(reason);
      return;
    }

    const remaining = 3 - nextWarning;
    const remainingText = remaining === 1 ? 'One more violation' : `${remaining} more violations`;
    setWarningMessage(`Warning ${nextWarning} of 3: ${reason}. ${remainingText} will submit your interview.`);
  }

  async function submitForViolation(reason) {
    if (submissionStartedRef.current) return;
    submissionStartedRef.current = true;
    setEvaluating(true);

    try {
      const finalAnswers = [...answersRef.current];
      const answerIndex = currentIdxRef.current;
      finalAnswers[answerIndex] = currentAnswerRef.current.trim()
        || accumulatedTranscriptRef.current.trim()
        || finalAnswers[answerIndex]
        || '';

      const transcribedAnswer = await stopRecording();
      if (transcribedAnswer?.trim()) {
        finalAnswers[answerIndex] = transcribedAnswer.trim();
      }
      await submitInterview(finalAnswers, true, reason);
    } catch (submitError) {
      console.error('Could not automatically submit the interview:', submitError);
      submissionStartedRef.current = false;
      evaluatingRef.current = false;
      setEvaluating(false);
      setError('Automatic submission failed. Please finish the interview manually.');
    }
  }

  // Cleanup mic & TTS on unmount
  useEffect(() => {
    return () => {
      isRecordingRef.current = false;
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        try { recognitionRef.current.stop(); } catch {}
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      window.speechSynthesis.cancel();
    };
  }, []);

  // Camera, audio, face, and device monitoring
  useEffect(() => {
    if (loading || error) return;

    let stream;
    let audioContext;
    let audioFrame;
    let detectionInterval;
    let cancelled = false;

    setMonitorStatus('Requesting camera and microphone access...');
    (async () => {
      try {
        permissionPromptCountRef.current += 1;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              width: { ideal: 1280 },
              height: { ideal: 720 }
            },
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true
            }
          });
        } finally {
          permissionPromptCountRef.current -= 1;
          permissionPromptIgnoreUntilRef.current = Date.now() + 1500;
        }
        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setMonitorStatus('Camera active. Loading face and device detection models...');

        const audioTrack = stream.getAudioTracks()[0];
        if (audioTrack && window.AudioContext) {
          audioContext = new window.AudioContext();
          audioContextRef.current = audioContext;
          audioContext.resume().catch(audioError => {
            console.error('Ambient sound monitoring is waiting for browser permission:', audioError);
            setMonitorError('Sound monitoring may need the first Start Answering click to activate.');
          });
          const analyser = audioContext.createAnalyser();
          analyser.fftSize = 2048;
          audioContext.createMediaStreamSource(stream).connect(analyser);
          const samples = new Uint8Array(analyser.fftSize);
          let speechStartedAt = 0;
          let quietStartedAt = 0;
          let speechReported = false;

          const monitorAudio = () => {
            if (cancelled) return;
            const now = Date.now();

            if (
              !isRecordingRef.current &&
              !isSpeakingRef.current &&
              now >= audioMonitoringIgnoreUntilRef.current &&
              !evaluatingRef.current &&
              audioContext.state === 'running'
            ) {
              analyser.getByteTimeDomainData(samples);
              let sum = 0;
              let peakAmplitude = 0;
              let zeroCrossings = 0;
              for (let i = 0; i < samples.length; i++) {
                const amplitude = (samples[i] - 128) / 128;
                sum += amplitude * amplitude;
                peakAmplitude = Math.max(peakAmplitude, Math.abs(amplitude));
                if (i > 0 && (samples[i - 1] - 128) * (samples[i] - 128) < 0) {
                  zeroCrossings++;
                }
              }
              const rms = Math.sqrt(sum / samples.length);
              const zeroCrossingRate = zeroCrossings / (samples.length - 1);
              const crestFactor = rms > 0 ? peakAmplitude / rms : 0;
              const speechLike = rms > 0.01 &&
                zeroCrossingRate > 0.001 &&
                zeroCrossingRate < 0.2 &&
                crestFactor < 6;

              if (speechLike) {
                speechStartedAt = speechStartedAt || now;
                quietStartedAt = 0;
                if (!speechReported && now - speechStartedAt >= 1200) {
                  speechReported = true;
                  recordViolation('Sustained speech detected while the answer button is off', 'audio');
                }
              } else {
                quietStartedAt = quietStartedAt || now;
                if (speechStartedAt && now - quietStartedAt > 250) {
                  speechStartedAt = 0;
                }
                if (now - quietStartedAt >= 1000) speechReported = false;
              }
            } else {
              speechStartedAt = 0;
              quietStartedAt = now;
              speechReported = false;
            }

            audioFrame = window.requestAnimationFrame(monitorAudio);
          };

          audioFrame = window.requestAnimationFrame(monitorAudio);
        } else {
          setMonitorError('Audio monitoring is unavailable in this browser.');
        }

        const tf = await import('@tensorflow/tfjs');
        await tf.ready();
        const [cocoSsd, blazeface] = await Promise.all([
          import('@tensorflow-models/coco-ssd'),
          import('@tensorflow-models/blazeface')
        ]);
        const [objectModel, faceModel] = await Promise.all([
          cocoSsd.load(),
          blazeface.load()
        ]);
        if (cancelled) return;
        setMonitorStatus(audioContext?.state === 'running'
          ? 'Camera and voice monitoring active.'
          : 'Camera monitoring active; voice monitoring is waiting for browser permission.');

        const deviceClasses = new Set(['cell phone', 'laptop', 'keyboard', 'mouse', 'remote']);
        setDeviceDetectionStatus('Scanning for phones and electronics...');
        let detecting = false;
        let deviceFrames = 0;
        let multipleFaceFrames = 0;
        let deviceActive = false;
        let multipleFacesActive = false;

        detectionInterval = window.setInterval(async () => {
          const video = videoRef.current;
          if (cancelled || detecting || !video || video.readyState < 2 || evaluatingRef.current) return;
          detecting = true;
          try {
            const [objects, faces] = await Promise.all([
              objectModel.detect(video, 10, 0.25),
              faceModel.estimateFaces(video, false)
            ]);
            if (cancelled) return;

            const detectedDevice = objects
              .filter((object) => {
                const className = object.class.toLowerCase();
                if (!deviceClasses.has(className) || object.score < 0.35) return false;
                const [, y, width, height] = object.bbox;
                const frameWidth = video.videoWidth || video.clientWidth;
                const frameHeight = video.videoHeight || video.clientHeight;
                if (!frameWidth || !frameHeight) return false;
                const areaRatio = (width * height) / (frameWidth * frameHeight);
                const centerY = (y + height / 2) / frameHeight;
                const minAreaRatio = className === 'mouse' || className === 'remote' ? 0.004 : 0.01;
                return areaRatio >= minAreaRatio && centerY >= 0.35;
              })
              .sort((a, b) => b.score - a.score)[0];
            const hasDevice = Boolean(detectedDevice);
            const nextDeviceStatus = detectedDevice
              ? `Detected ${detectedDevice.class} (${Math.round(detectedDevice.score * 100)}%)`
              : 'No supported device detected';
            setDeviceDetectionStatus(current => current === nextDeviceStatus ? current : nextDeviceStatus);
            deviceFrames = hasDevice ? deviceFrames + 1 : 0;
            if (deviceFrames >= 2 && !deviceActive) {
              deviceActive = true;
              recordViolation(`The camera detected a ${detectedDevice.class}`, 'device');
            } else if (!hasDevice) {
              deviceActive = false;
            }

            const faceCount = faces.filter(face => face.probability?.[0] >= 0.8).length;
            multipleFaceFrames = faceCount >= 2 ? multipleFaceFrames + 1 : 0;
            if (multipleFaceFrames >= 2 && !multipleFacesActive) {
              multipleFacesActive = true;
              recordViolation('The camera detected more than one face', 'faces');
            } else if (faceCount < 2) {
              multipleFacesActive = false;
            }
          } catch (detectionError) {
            if (cancelled) return;
            console.error('Camera monitoring failed:', detectionError);
            setMonitorStatus('Camera monitoring stopped.');
            setDeviceDetectionStatus('Device detection stopped.');
            setMonitorError('Camera monitoring encountered an error. Check camera access and reload the interview.');
            window.clearInterval(detectionInterval);
          } finally {
            detecting = false;
          }
        }, 1500);
      } catch (cameraError) {
        if (!cancelled) {
          console.error('Could not start interview monitoring:', cameraError);
          setMonitorStatus('Camera monitoring unavailable.');
          setDeviceDetectionStatus('Camera unavailable.');
          setMonitorError('Camera monitoring could not start. Check camera permissions and reload the interview.');
        }
      }
    })();

    const onFs = () => {
      const fs = !!document.fullscreenElement;
      setIsFullscreen(fs);
      if (
        wasFullscreen &&
        !fs &&
        permissionPromptCountRef.current === 0 &&
        Date.now() >= permissionPromptIgnoreUntilRef.current
      ) {
        recordViolation('Interview fullscreen was exited', 'fullscreen');
      }
      wasFullscreen = fs;
    };
    let wasFullscreen = !!document.fullscreenElement;
    document.addEventListener('fullscreenchange', onFs);
    setIsFullscreen(wasFullscreen);

    return () => {
      cancelled = true;
      document.removeEventListener('fullscreenchange', onFs);
      if (detectionInterval) window.clearInterval(detectionInterval);
      if (audioFrame) window.cancelAnimationFrame(audioFrame);
      if (audioContext) void audioContext.close();
      if (audioContextRef.current === audioContext) audioContextRef.current = null;
      if (stream) stream.getTracks().forEach(t => t.stop());
    };
  }, [loading, error]);
  useEffect(() => {
    if (!company || !round) {
      navigate('/');
    }
  }, []);

  // Load questions
  useEffect(() => {
    if (!company || !round) return;
    async function fetchQuestions() {
      setLoading(true);
      setError('');
      try {
        const [genRes, resumeRes] = await Promise.allSettled([
          axios.post('/api/interview/questions', {
            company: company.name,
            roundType: round.id,
            experienceLevel: experienceLevelId
          }),
          round.id !== 'DSA' && resumeText
            ? axios.post('/api/resume/questions', {
              resumeText,
              company: company.name,
              experienceLevel: experienceLevelId
            })
            : Promise.resolve({ data: { questions: [] } })
        ]);

        const genQs = genRes.status === 'fulfilled' ? (genRes.value.data.questions || []) : [];
        const genQuestionTypes = genRes.status === 'fulfilled' ? (genRes.value.data.questionTypes || []) : [];
        const resumeQs = resumeRes.status === 'fulfilled' ? (resumeRes.value.data.questions || []) : [];

        // DSA rounds stay focused on algorithms; other rounds may start with resume questions.
        const all = [...resumeQs, ...genQs];
        if (all.length === 0) throw new Error('No questions received.');
        setQuestions(all);
        setQuestionTypes([...new Array(resumeQs.length).fill('theory'), ...genQuestionTypes]);
        setAnswers(new Array(all.length).fill(''));
        setCodeAnswers(new Array(all.length).fill(''));
        setCodeLanguages(new Array(all.length).fill('javascript'));
        const emptyTestCases = new Array(all.length).fill(null).map(() => []);
        testCasesByQuestionRef.current = emptyTestCases;
        setTestCasesByQuestion(emptyTestCases);
      } catch (e) {
        setError(e.message || 'Failed to load questions. Please try again.');
      } finally {
        setLoading(false);
      }
    }
    fetchQuestions();
  }, []);

  useEffect(() => {
    const currentQuestion = questions[currentIdx];
    const isCodingQuestion = questionTypes[currentIdx] === 'coding';
    if (!currentQuestion || !isCodingQuestion) {
      setTestCasesLoading(false);
      setTestCasesError('');
      return;
    }

    let active = true;
    setTestCasesLoading(true);
    setTestCasesError('');
    axios.post('/api/interview/test-cases', {
      question: currentQuestion,
      experienceLevel: experienceLevelId
    }).then(({ data }) => {
      if (!active) return;
      const updated = [...testCasesByQuestionRef.current];
      updated[currentIdx] = data.testCases || [];
      testCasesByQuestionRef.current = updated;
      setTestCasesByQuestion(updated);
    }).catch((err) => {
      if (!active) return;
      setTestCasesError(err.response?.data?.error || 'Could not load sample test cases.');
    }).finally(() => {
      if (active) setTestCasesLoading(false);
    });

    return () => {
      active = false;
    };
  }, [questions, currentIdx, questionTypes, experienceLevelId, testCaseRetry]);

  // Speak question when it changes
  useEffect(() => {
    if (questions.length > 0 && !loading && ttsEnabled) {
      speakQuestion(questions[currentIdx]);
    }
  }, [currentIdx, questions, loading]);

  // Timer
  useEffect(() => {
    if (timerActive && timer > 0) {
      timerRef.current = setTimeout(() => setTimer(t => t - 1), 1000);
    } else if (timer === 0) {
      handleNext(true);
    }
    return () => clearTimeout(timerRef.current);
  }, [timerActive, timer]);

  // Start timer when recording begins
  useEffect(() => {
    if (isRecording) {
      setTimer(120);
      setTimerActive(true);
    } else {
      setTimerActive(false);
    }
  }, [isRecording]);

  function speakQuestion(text) {
    window.speechSynthesis.cancel();
    isSpeakingRef.current = false;
    audioMonitoringIgnoreUntilRef.current = Date.now() + 1000;
    setIsSpeaking(false);
    if (!ttsEnabled) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.9;
    utterance.pitch = 1;
    utterance.onstart = () => {
      isSpeakingRef.current = true;
      setIsSpeaking(true);
    };
    utterance.onend = () => {
      isSpeakingRef.current = false;
      audioMonitoringIgnoreUntilRef.current = Date.now() + 1000;
      setIsSpeaking(false);
    };
    utterance.onerror = () => {
      isSpeakingRef.current = false;
      audioMonitoringIgnoreUntilRef.current = Date.now() + 1000;
      setIsSpeaking(false);
    };
    isSpeakingRef.current = true;
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  function launchLivePreviewRecognition() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) return;

    try {
      const recognition = new SpeechRecognition();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      recognition.onresult = (e) => {
        let interim = '';
        let finalChunk = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) {
            finalChunk += t + ' ';
          } else {
            interim += t;
          }
        }
        if (finalChunk) {
          accumulatedTranscriptRef.current += finalChunk;
        }
        setCurrentAnswer((accumulatedTranscriptRef.current + interim).trimStart());
      };

      // If live SpeechRecognition fails (e.g. offline/network in Chrome), keep MediaRecorder running!
      recognition.onerror = (e) => {
        console.warn('Live speech preview unavailable:', e.error);
      };

      recognition.onend = () => {
        if (isRecordingRef.current) {
          setTimeout(() => {
            if (isRecordingRef.current) {
              try { launchLivePreviewRecognition(); } catch {}
            }
          }, 200);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch (err) {
      console.warn('Could not start live speech preview:', err);
    }
  }

  async function startRecording() {
    setMicError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone access is not supported in this browser or context (requires localhost/HTTPS). You can type your answer below.');
      return;
    }

    window.speechSynthesis.cancel();
    isSpeakingRef.current = false;
    audioMonitoringIgnoreUntilRef.current = Date.now() + 1000;
    setIsSpeaking(false);

    try {
      const audioContext = audioContextRef.current;
      if (audioContext?.state === 'suspended') {
        try {
          await audioContext.resume();
          if (audioContext.state === 'running') {
            setMonitorStatus('Camera and voice monitoring active.');
          }
          setMonitorError(current =>
            current === 'Sound monitoring may need the first Start Answering click to activate.'
              ? ''
              : current
          );
        } catch (audioError) {
          console.error('Could not start ambient sound monitoring:', audioError);
          setMonitorError('Ambient sound monitoring could not start in this browser.');
        }
      }
      permissionPromptCountRef.current += 1;
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } finally {
        permissionPromptCountRef.current -= 1;
        permissionPromptIgnoreUntilRef.current = Date.now() + 1500;
      }
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };
      recorder.start(250);
      mediaRecorderRef.current = recorder;

      accumulatedTranscriptRef.current = currentAnswer ? currentAnswer.trimEnd() + ' ' : '';
      isRecordingRef.current = true;
      setIsRecording(true);

      // Optional live preview via Web Speech API (falls back to Gemini audio transcription on stop)
      launchLivePreviewRecognition();
    } catch (permErr) {
      console.error('Microphone error:', permErr);
      setMicError(
        permErr.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow mic access in your browser address bar and try again.'
          : permErr.name === 'NotFoundError'
            ? 'No microphone detected. Please connect a microphone or type your answer below.'
            : `Could not access microphone (${permErr.message}). You can type your answer below.`
      );
    }
  }

  async function stopRecording() {
    isRecordingRef.current = false;
    setIsRecording(false);
    setTimerActive(false);

    if (recognitionRef.current) {
      recognitionRef.current.onend = null;
      try { recognitionRef.current.stop(); } catch {}
      recognitionRef.current = null;
    }

    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;

    let audioBlob = null;
    if (recorder && recorder.state !== 'inactive') {
      audioBlob = await new Promise((resolve) => {
        recorder.onstop = () => {
          const type = recorder.mimeType || 'audio/webm';
          resolve(new Blob(audioChunksRef.current, { type }));
        };
        try {
          recorder.stop();
        } catch {
          resolve(null);
        }
      });
    }

    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }

    // If live SpeechRecognition didn't capture anything, transcribe the recorded audio via Gemini backend
    const existingText = (accumulatedTranscriptRef.current || currentAnswer || '').trim();
    if (!existingText && audioBlob && audioBlob.size > 1000) {
      setIsTranscribing(true);
      try {
        const formData = new FormData();
        formData.append('audio', audioBlob, 'answer.webm');
        const { data } = await axios.post('/api/interview/transcribe', formData);
        if (data.transcript) {
          accumulatedTranscriptRef.current = data.transcript;
          setCurrentAnswer(data.transcript);
          return data.transcript;
        } else {
          setMicError('No speech was detected in your recording. Try speaking closer to the mic or type your answer.');
        }
      } catch (err) {
        console.error('Backend transcription failed:', err);
        setMicError('Could not transcribe audio automatically. Please type your answer below.');
      } finally {
        setIsTranscribing(false);
      }
    }
    return existingText;
  }

  async function handleNext(timeExpired = false) {
    const transcribed = await stopRecording();
    setMicError('');
    window.speechSynthesis.cancel();
    audioMonitoringIgnoreUntilRef.current = Date.now() + 1000;

    const finalText = (currentAnswer || transcribed || '').trim();
    const finalCode = (codeAnswersRef.current[currentIdx] || '').trim();
    const hasExplanation = finalText.split(/\s+/).filter(Boolean).length >= 5;
    const requiresCode = questionTypes[currentIdx] === 'coding' &&
      (isDsaRound || round?.id === 'Full SDE Loop');
    const requiresExplanation = isDsaRound || requiresCode;
    if (!timeExpired && ((requiresCode && !finalCode) || (requiresExplanation && !hasExplanation))) {
      const missing = [
        requiresCode && !finalCode ? 'write your code' : '',
        requiresExplanation && !hasExplanation ? 'explain your approach, correctness, time and space complexity, and edge cases' : ''
      ].filter(Boolean);
      setAnswerValidationError(`Before continuing, please ${missing.join(' and ')}.`);
      return;
    }
    setAnswerValidationError('');
    const updatedAnswers = [...answers];
    updatedAnswers[currentIdx] = finalText || '(No answer provided)';
    setAnswers(updatedAnswers);
    setCurrentAnswer('');
    accumulatedTranscriptRef.current = '';

    if (currentIdx < questions.length - 1) {
      try {
        const { data } = await axios.post('/api/interview/followup', {
          company: company.name,
          question: questions[currentIdx],
          answer: finalText || '(No answer provided)',
          code: codeAnswers[currentIdx] || '',
          language: codeLanguages[currentIdx] || 'javascript',
          roundType: round.id,
          experienceLevel: experienceLevelId
        });
        if (data.question) {
          const updated = [...questions];
          updated.splice(currentIdx + 1, 0, data.question);
          setQuestions(updated);
          setAnswers(prev => { const a = [...prev]; a.splice(currentIdx + 1, 0, ''); return a; });
          setCodeAnswers(prev => { const a = [...prev]; a.splice(currentIdx + 1, 0, ''); return a; });
          setCodeLanguages(prev => { const a = [...prev]; a.splice(currentIdx + 1, 0, codeLanguages[currentIdx] || 'javascript'); return a; });
          setQuestionTypes(prev => { const types = [...prev]; types.splice(currentIdx + 1, 0, data.questionType || 'theory'); return types; });
          setTestCasesByQuestion(prev => {
            const cases = [...prev];
            cases.splice(currentIdx + 1, 0, []);
            testCasesByQuestionRef.current = cases;
            return cases;
          });
        }
      } catch {}
      setCurrentIdx(i => i + 1);
      setTimer(120);
    } else {
      // All done — evaluate
      submitInterview(updatedAnswers);
    }
  }

  async function submitInterview(finalAnswers, alreadyStarted = false, submissionReason = '') {
    if (submissionStartedRef.current && !alreadyStarted) return;
    submissionStartedRef.current = true;
    evaluatingRef.current = true;
    setEvaluating(true);
    try {
      const qaPairs = questions.map((q, i) => ({
        question: q,
        answer: finalAnswers[i] || '(No answer provided)',
        code: codeAnswersRef.current[i] || '',
        language: codeLanguagesRef.current[i] || 'javascript',
        questionType: questionTypes[i] || 'theory',
        testCases: testCasesByQuestionRef.current[i] || []
      }));

      const { data } = await axios.post('/api/interview/evaluate', {
        company: company.name,
        answers: qaPairs,
        roundType: round.id,
        experienceLevel: experienceLevelId
      });

      const ev = data.evaluation || data;
      const mergedQA = qaPairs.map((qa, i) => ({
        question: qa.question,
        answer: qa.answer,
        code: qa.code,
        language: qa.language,
        questionType: qa.questionType,
        testCases: qa.testCases,
        score: ev.perQuestionFeedback?.[i]?.score,
        feedback: ev.perQuestionFeedback?.[i]?.feedback || ''
      }));

      const normalizedResult = {
        score: ev.overallScore ?? ev.score ?? 0,
        verdict: ev.finalVerdict ?? ev.verdict ?? 'No Hire',
        summary: ev.verdictReason ?? ev.summary ?? ev.overallFeedback ?? 'Interview completed.',
        strengths: ev.strengths || [],
        areasForImprovement: ev.areasForImprovement || [],
        ...(submissionReason ? { submissionReason } : {}),
        questionsAndAnswers: mergedQA
      };

      // Store in Firestore or localStorage fallback
      if (!isFirebaseConfigured) {
        const key = `ai_interviewer_history_${currentUser.email}`;
        const existing = JSON.parse(localStorage.getItem(key) || '[]');
        existing.unshift({
          id: Date.now().toString(),
          email: currentUser.email,
          company: company.id,
          round: round.id,
          experienceLevel: experienceLevelId,
          date: new Date().toISOString(),
          score: normalizedResult.score,
          verdict: normalizedResult.verdict,
          ...(submissionReason ? { submissionReason } : {}),
          questionsAndAnswers: mergedQA,
          feedback: normalizedResult
        });
        localStorage.setItem(key, JSON.stringify(existing));
      } else {
        const interviewData = {
          email: currentUser.email,
          company: company.id,
          round: round.id,
          experienceLevel: experienceLevelId,
          date: serverTimestamp(),
          score: normalizedResult.score,
          verdict: normalizedResult.verdict,
          ...(submissionReason ? { submissionReason } : {}),
          questionsAndAnswers: mergedQA,
          feedback: normalizedResult
        };

        const ref = collection(db, 'users', currentUser.uid, 'interviews');
        await addDoc(ref, interviewData);
      }

      navigate('/results', { state: { result: normalizedResult, company, round, experienceLevel } });
    } catch (e) {
      setError('Evaluation failed: ' + (e.response?.data?.error || e.message));
      submissionStartedRef.current = false;
      evaluatingRef.current = false;
      setEvaluating(false);
    }
  }

  function formatTime(s) {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, '0')}`;
  }

  // Tab switch detection
  useEffect(() => {
    const onVis = () => {
      if (
        document.hidden &&
        permissionPromptCountRef.current === 0 &&
        Date.now() >= permissionPromptIgnoreUntilRef.current
      ) {
        recordViolation('You left the interview tab', 'focus');
      }
    };
    const onBlur = () => {
      if (
        permissionPromptCountRef.current === 0 &&
        Date.now() >= permissionPromptIgnoreUntilRef.current
      ) {
        recordViolation('You left the interview window', 'focus');
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-50 dark:bg-[#0b1120]">
        <Loader2 size={40} className="text-indigo-500 animate-spin" />
        <p className="text-slate-800 dark:text-slate-200 text-lg font-medium">Preparing your interview questions...</p>
        <p className="text-slate-500 text-sm">AI is crafting {company?.name} style questions</p>
      </div>
    );
  }

  if (evaluating) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-50 dark:bg-[#0b1120]">
        <div className="relative">
          <div className="w-16 h-16 border-4 border-indigo-500/30 border-t-indigo-500 rounded-full animate-spin" />
        </div>
        <p className="text-slate-800 dark:text-slate-200 text-lg font-medium">Evaluating your answers...</p>
        <p className="text-slate-500 text-sm">AI is analyzing your performance</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-50 dark:bg-[#0b1120] px-4 text-center">
        <AlertCircle size={40} className="text-red-500" />
        <p className="text-red-600 dark:text-red-400 text-lg">{error}</p>
        <button onClick={() => navigate('/')} className="btn-secondary">Back to Dashboard</button>
      </div>
    );
  }

  const question = questions[currentIdx];
  const questionType = questionTypes[currentIdx] || 'theory';
  const isCodingQuestion = questionType === 'coding';
  const showCodeEditor = isCodingQuestion && (isDsaRound || round?.id === 'Full SDE Loop');
  const currentCode = codeAnswers[currentIdx] || '';
  const currentCodeLanguage = codeLanguages[currentIdx] || 'javascript';
  const currentTestCases = testCasesByQuestion[currentIdx] || [];

  return (
    <div className="min-h-screen flex flex-col transition-colors duration-300">
      {/* Header */}
      <div className="glass px-6 py-3.5">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center">
              <CompanyLogo companyId={company?.id} size={22} />
            </div>
            <div>
              <h1 className="font-editorial font-bold text-zinc-900 dark:text-white capitalize text-lg">{company?.name}</h1>
              <p className="text-zinc-500 dark:text-zinc-400 text-xs">
                {experienceLevel?.label || 'SDE I / New Grad'} · {round?.label}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              title="Toggle theme"
            >
              {isDark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            {/* TTS toggle */}
            <button
              onClick={() => {
                setTtsEnabled(v => !v);
                window.speechSynthesis.cancel();
                isSpeakingRef.current = false;
                audioMonitoringIgnoreUntilRef.current = Date.now() + 1000;
                setIsSpeaking(false);
              }}
              className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
              title="Toggle voice"
            >
              {ttsEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
            </button>
            {/* Timer */}
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-mono font-semibold ${
              timer < 30
                ? 'text-red-600 dark:text-red-400 bg-red-500/10'
                : 'text-slate-700 dark:text-slate-300 bg-slate-200/70 dark:bg-slate-800'
            }`}>
              <Clock size={14} />
              {formatTime(timer)}
            </div>
          </div>
        </div>
      </div>

      {/* Progress */}
      <div className="max-w-4xl mx-auto w-full px-6 pt-6">
        <ProgressBar current={currentIdx + 1} total={questions.length} />
      </div>

      {/* Main content */}
      <div className="flex-1 max-w-4xl mx-auto w-full px-6 py-6 flex flex-col gap-6">
        {warningMessage && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-amber-400/50 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <AlertCircle size={18} className="mt-0.5 flex-shrink-0" />
            <div>
              <p className="font-semibold">{warningMessage}</p>
              <p className="mt-1 text-xs opacity-80">Warnings: {warnings} / 3</p>
            </div>
          </div>
        )}
        {monitorStatus && (
          <div
            role="status"
            className="rounded-xl border border-zinc-300 bg-white/70 px-4 py-2 text-xs text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900/70 dark:text-zinc-300"
          >
            {monitorStatus}
          </div>
        )}
        {monitorError && (
          <div
            role="alert"
            className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-300"
          >
            {monitorError}
          </div>
        )}
        <div className="flex justify-end">
          <div className="text-right">
            <video ref={videoRef} autoPlay muted playsInline className="w-32 h-24 rounded-xl border border-zinc-300 dark:border-zinc-700 object-cover" />
            <p className={`mt-1 max-w-48 text-xs ${deviceDetectionStatus.startsWith('Detected') ? 'font-semibold text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400'}`}>
              {deviceDetectionStatus}
            </p>
            <p className="mt-1 max-w-48 text-xs text-zinc-500 dark:text-zinc-400">
              Sound alerts are best-effort while you are not answering; room noise may trigger one.
            </p>
          </div>
        </div>
          <InterviewerAvatar isSpeaking={isSpeaking} isRecording={isRecording} companyName={company?.name} />
        {/* Speaking indicator */}
        {isSpeaking && (
          <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 text-sm font-medium">
            <Volume2 size={14} className="animate-pulse" />
            Reading question aloud...
          </div>
        )}

        {/* Question card */}
        <div className="card flex-1 flex flex-col bg-white dark:bg-black border-2 border-black dark:border-white">
          <div className="flex items-start gap-3 mb-4">
            <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-500/10 px-3 py-1 rounded-full whitespace-nowrap">
              Q{currentIdx + 1}
            </span>
            <p className="text-black dark:text-white text-2xl leading-relaxed font-bold">{question}</p>
          </div>

          {showCodeEditor && (
            <section className="mt-5 overflow-hidden rounded-xl border border-zinc-300 dark:border-zinc-700">
              <div className="flex items-center justify-between gap-3 bg-zinc-100 px-4 py-2.5 dark:bg-zinc-900">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-white">Required code submission</h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Write your solution, then explain it below. AI reviews the code but does not execute it.
                  </p>
                </div>
                <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
                  Language
                  <select
                    value={currentCodeLanguage}
                    onChange={(e) => {
                      const updated = [...codeLanguagesRef.current];
                      updated[currentIdx] = e.target.value;
                      codeLanguagesRef.current = updated;
                      setCodeLanguages(updated);
                    }}
                    className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs text-zinc-900 outline-none focus:ring-2 focus:ring-indigo-500/40 dark:border-zinc-700 dark:bg-zinc-800 dark:text-white"
                  >
                    <option value="javascript">JavaScript</option>
                    <option value="python">Python</option>
                    <option value="java">Java</option>
                    <option value="cpp">C++</option>
                  </select>
                </label>
              </div>
              <textarea
                value={currentCode}
                onChange={(e) => {
                  const updated = [...codeAnswersRef.current];
                  updated[currentIdx] = e.target.value;
                  codeAnswersRef.current = updated;
                  setCodeAnswers(updated);
                  setAnswerValidationError('');
                }}
                aria-label={`Code answer for question ${currentIdx + 1}`}
                placeholder={`Write your ${currentCodeLanguage === 'cpp' ? 'C++' : currentCodeLanguage} solution here...`}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                className="min-h-[240px] w-full resize-y bg-[#0d1117] p-4 font-mono text-sm leading-6 text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              <div className="border-t border-zinc-700 bg-zinc-950 px-4 py-3">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-200">Sample test cases</h4>
                  <span className="text-[11px] text-zinc-500">Examples only · not run automatically</span>
                </div>
                {testCasesLoading && (
                  <p className="text-xs text-zinc-400">Preparing test cases for this problem...</p>
                )}
                {testCasesError && (
                  <div className="flex items-center justify-between gap-3 text-xs text-red-300">
                    <span>{testCasesError}</span>
                    <button
                      type="button"
                      onClick={() => setTestCaseRetry((attempt) => attempt + 1)}
                      className="rounded border border-red-400/40 px-2 py-1 hover:bg-red-400/10"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!testCasesLoading && !testCasesError && currentTestCases.map((testCase, index) => (
                  <div key={`${currentIdx}-${index}`} className="mb-2 last:mb-0 rounded-lg border border-zinc-800 bg-black/40 p-3">
                    <p className="mb-2 text-[11px] font-semibold text-zinc-400">Case {index + 1}: {testCase.purpose}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div>
                        <p className="mb-1 text-[10px] uppercase text-zinc-500">Input</p>
                        <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs text-zinc-200">{testCase.input}</pre>
                      </div>
                      <div>
                        <p className="mb-1 text-[10px] uppercase text-zinc-500">Expected output</p>
                        <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs text-emerald-300">{testCase.expectedOutput}</pre>
                      </div>
                    </div>
                  </div>
                ))}
                {!testCasesLoading && !testCasesError && currentTestCases.length === 0 && (
                  <p className="text-xs text-zinc-500">No sample test cases are available yet.</p>
                )}
              </div>
            </section>
          )}

          {/* Answer transcript */}
          <div className="mt-4 flex-1 min-h-[140px] rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60 p-4 flex flex-col">
            <textarea
              value={currentAnswer}
              placeholder={isRecording
                ? 'Listening... (explain your approach, correctness, time/space complexity, and edge cases)'
                : isCodingQuestion
                  ? 'Explain your approach, why the code is correct, its time and space complexity, and important edge cases...'
                  : isDsaRound
                    ? 'Explain the data structure or algorithm, its time and space complexity, and important edge cases...'
                  : 'Your spoken answer will appear here when you start recording (or type as fallback)...'}
              className="w-full flex-1 bg-transparent text-slate-800 dark:text-slate-200 placeholder-slate-400 dark:placeholder-slate-500 resize-none focus:outline-none leading-relaxed min-h-[110px]"
              onChange={(e) => {
                setCurrentAnswer(e.target.value);
                accumulatedTranscriptRef.current = e.target.value;
                setAnswerValidationError('');
              }}
            />
          </div>

          {answerValidationError && (
            <div role="alert" className="mt-3 rounded-xl border border-amber-400/50 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              {answerValidationError}
            </div>
          )}

          {/* Audio wave */}
          <div className="mt-4">
            <AudioWave isActive={isRecording} />
          </div>

          {isTranscribing && (
            <div className="mt-3 flex items-center justify-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
              <Loader2 size={14} className="animate-spin" />
              <span>Transcribing your recorded audio...</span>
            </div>
          )}

          {micError && (
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/30 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-400">
              <AlertCircle size={15} className="flex-shrink-0" />
              <span>{micError}</span>
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="flex items-center justify-between gap-4">
          {!isRecording ? (
            <button
              onClick={startRecording}
              className="btn-primary flex items-center gap-2 flex-1 justify-center"
            >
              <Mic size={20} />
              Start Answering
            </button>
          ) : (
            <button
              onClick={stopRecording}
              className="flex items-center gap-2 flex-1 justify-center py-3 px-6 rounded-xl font-semibold text-white transition-all duration-200"
              style={{ background: 'linear-gradient(135deg, #ef4444, #dc2626)', boxShadow: '0 4px 15px rgba(239,68,68,0.3)' }}
            >
              <MicOff size={20} />
              Stop Recording
            </button>
          )}

          <button
            onClick={handleNext}
            className="btn-secondary flex items-center gap-2 whitespace-nowrap"
          >
            {currentIdx < questions.length - 1 ? (
              <><SkipForward size={18} /> {isDsaRound ? 'Submit & Next' : 'Skip / Next'}</>
            ) : (
              <><ChevronRight size={18} /> {isDsaRound ? 'Submit & Finish' : 'Finish'}</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
