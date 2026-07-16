'use client';

import { useState, useEffect, useRef } from 'react';
import { 
  Wifi, 
  WifiOff, 
  AlertTriangle,
  ShieldAlert
} from 'lucide-react';

export default function Home() {
  // Topics configurations (Read-only on the client, configured backend-side)
  const controlTopic = 'crossing/alarm/control';
  const statusTopic = 'crossing/alarm/status';

  // Server-Sent Events Stream connection status
  const [streamStatus, setStreamStatus] = useState<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');

  // ESP32 Finite State Machine (FSM) State: IDLE, PROBING, ACTIVE
  const [fsmState, setFsmState] = useState<'IDLE' | 'PROBING' | 'ACTIVE'>('IDLE');

  // Big Timer (ML Prediction): Countdown until next alarm rotation
  const [duration, setDuration] = useState(300000); // 5 minutes default
  const [timeRemaining, setTimeRemaining] = useState(300000);
  const [isRunning, setIsRunning] = useState(true);
  
  // Small Timer: Count-up tracking elapsed time since last alarm rotation
  const [lastAlarmTimestamp, setLastAlarmTimestamp] = useState<number>(0);
  const [timeSinceLastAlarm, setTimeSinceLastAlarm] = useState(0);

  const intervalRef = useRef<number | null>(null);

  // Initialize simulated last alarm baseline on component mount
  useEffect(() => {
    const saved = localStorage.getItem('benton_last_alarm_time');
    setLastAlarmTimestamp(saved ? Number(saved) : Date.now() - 45000);
  }, []);

  // Save last alarm timestamp locally to survive reloads
  useEffect(() => {
    if (lastAlarmTimestamp > 0) {
      localStorage.setItem('benton_last_alarm_time', lastAlarmTimestamp.toString());
    }
  }, [lastAlarmTimestamp]);

  // Keep the "Time since last alarm" counting up continuously in background
  useEffect(() => {
    if (lastAlarmTimestamp === 0) return;
    
    const timer = setInterval(() => {
      setTimeSinceLastAlarm(Date.now() - lastAlarmTimestamp);
    }, 10);
    return () => clearInterval(timer);
  }, [lastAlarmTimestamp]);

  // Establish SSE stream connection to Next.js MQTT Proxy Backend
  useEffect(() => {
    setStreamStatus('connecting');
    const eventSource = new EventSource('/api/crossing/stream');

    eventSource.onopen = () => {
      setStreamStatus('connected');
    };

    eventSource.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.event === 'connected') return;

        const topic = data.topic;
        const payload = data.payload.trim();
        const command = payload.toLowerCase();

        // Handle FSM state changes published by the ESP32 edge device
        if (topic === 'crossing/state' || topic === 'crossing/status') {
          const stateUpper = payload.toUpperCase();
          if (stateUpper === 'ACTIVE') {
            setFsmState('ACTIVE');
            setTimeRemaining(0);
            setIsRunning(false);
            setLastAlarmTimestamp(Date.now());
          } else if (stateUpper === 'PROBING') {
            setFsmState('PROBING');
          } else if (stateUpper === 'IDLE') {
            setFsmState('IDLE');
          }
        } 
        // Handle predicted timer updates from the ML model
        else if (topic === 'crossing/alarm/time' || topic === 'crossing/alarm/prediction') {
          const secs = parseInt(payload, 10);
          if (!isNaN(secs) && secs > 0) {
            const ms = secs * 1000;
            setDuration(ms);
            setTimeRemaining(ms);
            setIsRunning(true);
            
            // If countdown is updated, the previous alarm has ended, FSM moves to IDLE
            if (fsmState === 'ACTIVE') {
              setFsmState('IDLE');
            }
          }
        }
        // Keep supporting legacy control topic commands
        else if (topic === controlTopic) {
          if (command === 'start' || command === 'play') {
            setIsRunning(true);
          } else if (command === 'stop' || command === 'pause') {
            setIsRunning(false);
          } else if (command === 'reset') {
            setIsRunning(false);
            setTimeRemaining(duration);
          } else if (command === 'trigger' || command === 'alarm') {
            setTimeRemaining(0);
            setIsRunning(false);
            setLastAlarmTimestamp(Date.now());
            setFsmState('ACTIVE');
          } else if (command.startsWith('duration:')) {
            const secs = parseInt(command.split(':')[1], 10);
            if (!isNaN(secs) && secs > 0) {
              const ms = secs * 1000;
              setDuration(ms);
              setTimeRemaining(ms);
            }
          }
        }
      } catch (err) {
        console.error('[SSE Client] Error parsing event data:', err);
      }
    };

    eventSource.onerror = (err) => {
      console.error('[SSE Client] Stream error:', err);
      setStreamStatus('error');
    };

    return () => {
      eventSource.close();
      setStreamStatus('disconnected');
    };
  }, [duration, fsmState]);

  // Fetch helper to invoke actions on the secure Next.js route API
  const triggerServerCommand = async (cmd: string) => {
    try {
      await fetch('/api/crossing/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: cmd }),
      });
    } catch (err) {
      console.error('[Client Control] Failed to trigger remote action:', err);
    }
  };

  // Accurate countdown timer updates using offset calculations
  useEffect(() => {
    if (isRunning) {
      const startTime = Date.now();
      const initialRemaining = timeRemaining;

      intervalRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startTime;
        const remaining = initialRemaining - elapsed;

        if (remaining <= 0) {
          setTimeRemaining(0);
          setIsRunning(false);
          setLastAlarmTimestamp(Date.now());
          setFsmState('ACTIVE'); // Countdown end triggers the active alarm rotation
          if (intervalRef.current) clearInterval(intervalRef.current);
          
          triggerServerCommand('alarm');
        } else {
          setTimeRemaining(remaining);
        }
      }, 10);
    } else {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    }

    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };
  }, [isRunning, timeRemaining]);

  // Time format helper: MM:SS.hh (Minutes, Seconds, Centiseconds)
  const formatTime = (ms: number) => {
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    const centiseconds = Math.floor((ms % 1000) / 10);

    const pad = (num: number, size: number = 2) => num.toString().padStart(size, '0');
    return `${pad(minutes)}:${pad(seconds)}.${pad(centiseconds)}`;
  };

  const getStatusColor = () => {
    switch (streamStatus) {
      case 'connected': return 'text-teal-400 border-teal-500/25 bg-teal-500/5';
      case 'connecting': return 'text-yellow-400 border-yellow-500/25 bg-yellow-500/5 animate-pulse';
      case 'error': return 'text-rose-400 border-rose-500/25 bg-rose-500/5';
      default: return 'text-slate-400 border-slate-500/25 bg-slate-500/5';
    }
  };

  const getAlarmState = () => {
    if (fsmState === 'ACTIVE' || timeRemaining === 0) return { label: 'ALARM ROTATION ACTIVE', color: 'text-rose-500 bg-rose-500/10 border-rose-500/30 shadow-[0_0_15px_rgba(244,63,94,0.2)] animate-pulse' };
    if (fsmState === 'PROBING' || timeRemaining < 30000) return { label: 'ROTATION INCOMING', color: 'text-amber-500 bg-amber-500/10 border-amber-500/30 animate-pulse' };
    if (isRunning) return { label: '', color: '' };
    return { label: 'STANDBY', color: 'text-slate-400 bg-slate-900/60 border-slate-800' };
  };

  const alarmState = getAlarmState();

  return (
    <div className="relative min-h-screen bg-[#07090e] text-slate-200 antialiased font-sans flex flex-col justify-between w-full overflow-hidden">
      
      {/* Background Image Layer (Blurred for aesthetic blending) */}
      <div 
        className="absolute inset-0 bg-cover bg-center filter blur-[12px] opacity-40 scale-105 pointer-events-none z-0"
        style={{ backgroundImage: "url('/benton-junction.jpg')" }}
      />
      
      {/* Deep dark gradient overlay to anchor contrast */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_80%_80%_at_50%_-20%,rgba(30,41,59,0.35),rgba(7,9,14,0.85))] pointer-events-none z-0" />

      {/* Top Header */}
      <header className="relative z-10 border-b border-slate-900/60 bg-[#090d16]/75 backdrop-blur-md sticky top-0 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="relative flex items-center justify-center w-10 h-10 rounded-xl bg-slate-950 border border-slate-800/80">
            <ShieldAlert className="w-5 h-5 text-teal-400 drop-shadow-[0_0_6px_rgba(45,212,191,0.5)]" />
          </div>
          <div>
            <h1 className="text-lg font-bold bg-clip-text text-transparent bg-gradient-to-r from-teal-400 via-indigo-200 to-slate-200 tracking-tight">
              BENTON SIGNALING
            </h1>
            <p className="text-[10px] text-slate-500 font-mono tracking-wider">LIPPO KARAWACI • SIGNAL UNIT</p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {/* Node server proxy connection status */}
          <div className={`px-3 py-1.5 rounded-full border text-xs font-mono flex items-center gap-2 transition-colors ${getStatusColor()}`}>
            {streamStatus === 'connected' ? (
              <Wifi className="w-3.5 h-3.5 text-teal-400" />
            ) : (
              <WifiOff className="w-3.5 h-3.5" />
            )}
            <span className="capitalize">{streamStatus}</span>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="relative z-10 flex-1 max-w-2xl w-full mx-auto p-4 md:p-8 flex flex-col justify-center items-center">
        
        {/* Dual-Timer Industrial Signaling Panel */}
        <div className={`relative overflow-hidden w-full rounded-3xl border p-8 flex flex-col items-center justify-center min-h-[440px] shadow-[0_20px_50px_rgba(0,0,0,0.5)] transition-all duration-300 ${
          fsmState === 'ACTIVE' || timeRemaining === 0 
            ? 'border-rose-500/40 bg-rose-950/5' 
            : 'border-slate-800/80 bg-[#090d16]/40 backdrop-blur-xl'
        }`}>
          {/* Flashing hazard stripes overlay if alarm is active */}
          {(fsmState === 'ACTIVE' || timeRemaining === 0) && (
            <div className="absolute inset-0 opacity-[0.03] pointer-events-none bg-[repeating-linear-gradient(45deg,#f43f5e,#f43f5e_10px,#000_10px,#000_20px)]"></div>
          )}

          {/* Glowing backgrounds */}
          <div className="absolute top-0 -left-20 w-80 h-80 bg-indigo-500/5 rounded-full filter blur-[80px] pointer-events-none"></div>
          <div className="absolute bottom-0 -right-20 w-80 h-80 bg-teal-500/5 rounded-full filter blur-[80px] pointer-events-none"></div>

          <div className="text-center w-full flex flex-col items-center">
            
            {/* ESP32 Edge FSM State Indicators */}
            <div className="flex gap-2 mb-6 font-mono text-[9px] text-slate-500 uppercase tracking-widest bg-slate-950/40 px-3.5 py-1.5 rounded-xl border border-slate-900/60 select-none">
              <span className={`font-extrabold transition-all duration-305 ${fsmState === 'IDLE' ? 'text-teal-400 drop-shadow-[0_0_4px_rgba(45,212,191,0.2)]' : 'opacity-25'}`}>IDLE</span>
              <span>•</span>
              <span className={`font-extrabold transition-all duration-305 ${fsmState === 'PROBING' ? 'text-amber-400 drop-shadow-[0_0_5px_rgba(245,158,11,0.2)]' : 'opacity-25'}`}>PROBING</span>
              <span>•</span>
              <span className={`font-extrabold transition-all duration-305 ${fsmState === 'ACTIVE' ? 'text-rose-500 drop-shadow-[0_0_6px_rgba(244,63,94,0.4)]' : 'opacity-25'}`}>ACTIVE</span>
            </div>

            {/* Sector 1: ML Prediction Countdown */}
            <div className="space-y-2 w-full flex flex-col items-center">
              <span className="text-xs font-bold uppercase tracking-[0.25em] text-teal-400/85">
                Machine Learning Prediction
              </span>
              <span className="text-[10px] uppercase font-mono text-slate-500 tracking-wider">
                Benton Crossing • Lippo Karawaci
              </span>
              
              {/* Large countdown display */}
              <div className={`text-7xl sm:text-8xl font-black font-mono tracking-wider transition-all duration-300 tabular-nums my-4 drop-shadow-[0_0_20px_rgba(255,255,255,0.06)] ${
                fsmState === 'ACTIVE' || timeRemaining === 0 
                  ? 'text-rose-500 drop-shadow-[0_0_35px_rgba(244,63,94,0.45)]' 
                  : fsmState === 'PROBING' || timeRemaining < 30000 
                  ? 'text-amber-500 drop-shadow-[0_0_30px_rgba(245,158,11,0.3)]' 
                  : 'text-slate-100'
              }`}>
                {formatTime(timeRemaining)}
              </div>

              {/* State status badge */}
              {alarmState.label && (
                <div className={`px-4 py-1.5 rounded-full border text-[11px] font-bold font-mono tracking-wider flex items-center gap-1.5 transition-all duration-300 ${alarmState.color}`}>
                  {(fsmState === 'ACTIVE' || timeRemaining === 0) && <AlertTriangle className="w-3.5 h-3.5 text-rose-500 animate-bounce" />}
                  <span>{alarmState.label}</span>
                </div>
              )}
            </div>

            {/* Industrial Separation Line */}
            <div className="w-full border-t border-slate-900/60 my-7 relative">
              <div className="absolute inset-0 bg-gradient-to-r from-transparent via-slate-800/30 to-transparent h-px"></div>
            </div>

            {/* Sector 2: Time Since Last Alarm Count-Up */}
            <div className="space-y-1 w-full flex flex-col items-center">
              {/* Smaller count-up display */}
              <div className="text-3xl sm:text-4xl font-extrabold font-mono tracking-wide text-slate-350 drop-shadow-[0_0_12px_rgba(255,255,255,0.02)] tabular-nums">
                {formatTime(timeSinceLastAlarm)}
              </div>
              
              <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                Time since last alarm
              </span>
            </div>

          </div>
        </div>

      </main>

      {/* Bottom Footer Info */}
      <footer className="relative z-10 border-t border-slate-900/60 bg-[#05070c]/90 backdrop-blur-md px-6 py-4 flex items-center justify-center text-xs text-slate-650 font-mono w-full">
        <div>
          Made by Christopher G., Christian O., and Evan L.
        </div>
      </footer>

    </div>
  );
}
