use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

use anyhow::{anyhow, bail, Result};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

use super::wav::RATE;

pub const DEFAULT_SCREEN_DEVICE: &str = "BlackHole 2ch";

pub fn disabled() -> bool {
    std::env::var_os("LEO_NO_MICROPHONE").is_some_and(|v| !v.is_empty() && v != "0")
}

pub fn screen_device() -> Option<String> {
    std::env::var("LEO_SCREEN_DEVICE")
        .ok()
        .filter(|name| !name.trim().is_empty())
}

pub fn at_least(version: &str, wanted: (u32, u32)) -> bool {
    let mut parts = version.trim().split('.').map(|p| p.parse::<u32>().ok());
    match (parts.next().flatten(), parts.next().flatten().or(Some(0))) {
        (Some(major), Some(minor)) => (major, minor) >= wanted,
        _ => false,
    }
}

#[cfg(target_os = "macos")]
fn system_version() -> Option<String> {
    let name = std::ffi::CString::new("kern.osproductversion").ok()?;
    let mut buffer = [0u8; 32];
    let mut size = buffer.len();
    let status = unsafe {
        libc::sysctlbyname(
            name.as_ptr(),
            buffer.as_mut_ptr().cast(),
            &mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    if status != 0 {
        return None;
    }
    let text = &buffer[..size.min(buffer.len())];
    let end = text.iter().position(|b| *b == 0).unwrap_or(text.len());
    String::from_utf8(text[..end].to_vec()).ok()
}

pub fn records_what_plays() -> bool {
    #[cfg(target_os = "macos")]
    {
        system_version().is_some_and(|v| at_least(&v, (14, 6)))
    }
    #[cfg(not(target_os = "macos"))]
    {
        cfg!(windows)
    }
}

fn named(host: &cpal::Host, wanted: &str) -> Option<cpal::Device> {
    let wanted = wanted.to_lowercase();
    host.input_devices()
        .ok()?
        .chain(host.output_devices().ok()?)
        .find(|d| device_name(d).to_lowercase().contains(&wanted))
}

fn device_name(device: &cpal::Device) -> String {
    device
        .description()
        .map(|d| d.name().to_string())
        .unwrap_or_default()
}

fn headset_blocks(windows: bool, output_takes_input: bool, has_loopback: bool) -> bool {
    !windows && output_takes_input && !has_loopback
}

pub fn output_is_headset() -> bool {
    if disabled() || screen_device().is_some() || !records_what_plays() {
        return false;
    }
    let host = cpal::default_host();
    host.default_output_device().is_some_and(|output| {
        headset_blocks(
            cfg!(windows),
            output.supports_input(),
            named(&host, DEFAULT_SCREEN_DEVICE).is_some(),
        )
    })
}

fn find_device(screen: bool) -> Result<cpal::Device> {
    let host = cpal::default_host();
    if !screen {
        return host.default_input_device().ok_or_else(|| {
            anyhow!("No microphone found. Plug one in, or check your sound settings.")
        });
    }
    if let Some(wanted) = screen_device() {
        return named(&host, &wanted).ok_or_else(|| {
            anyhow!("No audio device named '{wanted}' (LEO_SCREEN_DEVICE). Unset it to record what the computer plays.")
        });
    }
    if records_what_plays() {
        let output = host.default_output_device().ok_or_else(|| {
            anyhow!("No speakers or headphones found to record what the computer plays.")
        })?;
        let loopback = named(&host, DEFAULT_SCREEN_DEVICE);
        if headset_blocks(cfg!(windows), output.supports_input(), loopback.is_some()) {
            bail!(
                "{} is a microphone and speakers in one, so leo cannot record only what it plays.\n  \
                 Switch the sound output to other speakers or headphones, then try again.",
                device_name(&output)
            );
        }
        return Ok(loopback
            .filter(|_| !cfg!(windows) && output.supports_input())
            .unwrap_or(output));
    }
    if let Some(device) = named(&host, DEFAULT_SCREEN_DEVICE) {
        return Ok(device);
    }
    if cfg!(target_os = "macos") {
        bail!(
            "Recording what the computer plays needs macOS 14.6 or newer.\n  \
             On this Mac, set up BlackHole instead:\n  \
             1. brew install blackhole-2ch\n  \
             2. Audio MIDI Setup → New Multi-Output Device (Speakers + BlackHole 2ch)\n  \
             3. Set that Multi-Output Device as System Output"
        );
    }
    bail!(
        "Recording what the computer plays is not built in here yet.\n  \
         Set LEO_SCREEN_DEVICE to a monitor device (see: pactl list sources short)."
    )
}

pub fn warm_up() {
    if disabled() {
        return;
    }
    static STARTED: std::sync::OnceLock<()> = std::sync::OnceLock::new();
    STARTED.get_or_init(|| {
        let _ = std::thread::Builder::new()
            .name("leo-audio-warm-up".into())
            .spawn(|| {
                let _ = cpal::default_host().default_input_device();
            });
    });
}

pub fn microphone_name() -> Option<String> {
    if disabled() {
        return None;
    }
    cpal::default_host()
        .default_input_device()
        .map(|d| device_name(&d))
}

pub struct Resampler {
    step: f64,
    cutoff: f64,
    half: usize,
    buffer: Vec<f32>,
    at: f64,
    fed: bool,
}

impl Resampler {
    pub fn new(from: u32, to: u32) -> Resampler {
        let step = from as f64 / to as f64;
        let half = (16.0 * step.max(1.0)).ceil() as usize;
        Resampler {
            step,
            cutoff: (to as f64 / from as f64).min(1.0) * 0.95,
            half,
            buffer: vec![0.0; half],
            at: half as f64,
            fed: false,
        }
    }

    fn kernel(&self, x: f64) -> f64 {
        let width = self.half as f64;
        if x.abs() >= width {
            return 0.0;
        }
        let sinc = if x == 0.0 {
            1.0
        } else {
            let a = std::f64::consts::PI * self.cutoff * x;
            a.sin() / a
        };
        let window = 0.5 + 0.5 * (std::f64::consts::PI * x / width).cos();
        self.cutoff * sinc * window
    }

    pub fn push(&mut self, input: &[f32], out: &mut Vec<i16>) {
        self.fed |= !input.is_empty();
        if (self.step - 1.0).abs() < f64::EPSILON {
            out.extend(input.iter().map(|x| to_i16(*x)));
            return;
        }
        self.buffer.extend_from_slice(input);
        while self.at + (self.half as f64) < self.buffer.len() as f64 {
            let centre = self.at.floor() as isize;
            let mut sum = 0.0;
            for k in (centre - self.half as isize + 1)..=(centre + self.half as isize) {
                if k < 0 {
                    continue;
                }
                sum += self.buffer[k as usize] as f64 * self.kernel(self.at - k as f64);
            }
            out.push(to_i16(sum as f32));
            self.at += self.step;
        }
        let keep_from = (self.at.floor() as usize).saturating_sub(self.half);
        if keep_from > 0 {
            self.buffer.drain(..keep_from);
            self.at -= keep_from as f64;
        }
    }

    pub fn finish(&mut self, out: &mut Vec<i16>) {
        if self.fed && (self.step - 1.0).abs() >= f64::EPSILON {
            self.push(&vec![0.0; self.half + 1], out);
        }
    }
}

fn to_i16(x: f32) -> i16 {
    (x.clamp(-1.0, 1.0) * 32767.0).round() as i16
}

fn mono<T: Copy>(
    data: &[T],
    channels: usize,
    loudest: bool,
    convert: impl Fn(T) -> f32,
) -> Vec<f32> {
    let channels = channels.max(1);
    if loudest && channels > 1 {
        let mut energy = vec![0f32; channels];
        for frame in data.chunks(channels) {
            for (sum, s) in energy.iter_mut().zip(frame) {
                *sum += convert(*s).powi(2);
            }
        }
        let best = energy
            .iter()
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(b.1))
            .map_or(0, |(channel, _)| channel);
        return data
            .chunks(channels)
            .map(|frame| frame.get(best).map_or(0.0, |s| convert(*s)))
            .collect();
    }
    data.chunks(channels)
        .map(|frame| frame.iter().map(|s| convert(*s)).sum::<f32>() / frame.len() as f32)
        .collect()
}

pub fn fatal(kind: cpal::ErrorKind) -> bool {
    !matches!(
        kind,
        cpal::ErrorKind::DeviceChanged | cpal::ErrorKind::Xrun | cpal::ErrorKind::RealtimeDenied
    )
}

fn build(
    device: &cpal::Device,
    raw: SyncSender<Vec<f32>>,
    problem: Arc<Mutex<Option<String>>>,
    dropped: Arc<AtomicU64>,
    loudest: bool,
) -> Result<(cpal::Stream, u32)> {
    let config = if device.supports_input() {
        device.default_input_config()
    } else {
        device.default_output_config()
    }
    .map_err(|e| anyhow!("the microphone cannot record: {e}"))?;
    let rate = config.sample_rate();
    let channels = config.channels() as usize;
    let format = config.sample_format();
    let stream_config: cpal::StreamConfig = config.into();
    let on_error = move |e: cpal::Error| {
        if !fatal(e.kind()) {
            return;
        }
        if let Ok(mut p) = problem.lock() {
            p.get_or_insert_with(|| format!("the audio device stopped: {e}"));
        }
    };
    let send = move |samples: Vec<f32>| match raw.try_send(samples) {
        Ok(()) | Err(TrySendError::Disconnected(_)) => {}
        Err(TrySendError::Full(samples)) => {
            dropped.fetch_add(
                samples.len() as u64 * RATE as u64 / rate as u64,
                Ordering::Relaxed,
            );
        }
    };
    let open = |stream_config: cpal::StreamConfig| -> Result<cpal::Stream> {
        match format {
            cpal::SampleFormat::F32 => device.build_input_stream(
                stream_config,
                {
                    let send = send.clone();
                    move |data: &[f32], _: &cpal::InputCallbackInfo| {
                        send(mono(data, channels, loudest, |s| s))
                    }
                },
                on_error.clone(),
                None,
            ),
            cpal::SampleFormat::I16 => device.build_input_stream(
                stream_config,
                {
                    let send = send.clone();
                    move |data: &[i16], _: &cpal::InputCallbackInfo| {
                        send(mono(data, channels, loudest, |s| s as f32 / 32768.0))
                    }
                },
                on_error.clone(),
                None,
            ),
            cpal::SampleFormat::I32 => device.build_input_stream(
                stream_config,
                {
                    let send = send.clone();
                    move |data: &[i32], _: &cpal::InputCallbackInfo| {
                        send(mono(data, channels, loudest, |s| {
                            s as f32 / 2_147_483_648.0
                        }))
                    }
                },
                on_error.clone(),
                None,
            ),
            cpal::SampleFormat::U16 => device.build_input_stream(
                stream_config,
                {
                    let send = send.clone();
                    move |data: &[u16], _: &cpal::InputCallbackInfo| {
                        send(mono(data, channels, loudest, |s| {
                            (s as f32 - 32768.0) / 32768.0
                        }))
                    }
                },
                on_error.clone(),
                None,
            ),
            other => bail!("the microphone uses an audio format leo cannot read ({other})"),
        }
        .map_err(|e| anyhow!("could not open the microphone: {e}"))
    };
    #[cfg(windows)]
    let stream = {
        let mut buffered = stream_config;
        buffered.buffer_size = cpal::BufferSize::Fixed(rate / 2);
        open(buffered).or_else(|_| open(stream_config))?
    };
    #[cfg(not(windows))]
    let stream = open(stream_config)?;
    stream
        .play()
        .map_err(|e| anyhow!("could not start the microphone: {e}"))?;
    Ok((stream, rate))
}

const MOST_AUDIO_CHUNKS: usize = 64;
const AUDIO_WAIT: Duration = Duration::from_millis(10);
const LAST_BLOCK_WAIT: Duration = Duration::from_millis(60);
const LAST_AUDIO_WAIT: Duration = Duration::from_millis(250);

fn deliver_audio(out: &SyncSender<Vec<i16>>, mut samples: Vec<i16>, stop: &AtomicBool) -> bool {
    while !stop.load(Ordering::Relaxed) {
        match out.try_send(samples) {
            Ok(()) => return true,
            Err(TrySendError::Full(waiting)) => {
                samples = waiting;
                std::thread::sleep(AUDIO_WAIT);
            }
            Err(TrySendError::Disconnected(_)) => return false,
        }
    }
    false
}

fn deliver_last_audio(out: &SyncSender<Vec<i16>>, mut samples: Vec<i16>, wait: Duration) -> bool {
    let deadline = std::time::Instant::now() + wait;
    loop {
        match out.try_send(samples) {
            Ok(()) => return true,
            Err(TrySendError::Full(waiting)) if std::time::Instant::now() < deadline => {
                samples = waiting;
                std::thread::sleep(AUDIO_WAIT);
            }
            Err(_) => return false,
        }
    }
}

pub struct Mic {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    pub problem: Arc<Mutex<Option<String>>>,
    pub dropped: Arc<AtomicU64>,
    heard: Arc<AtomicBool>,
    pub fell_back: bool,
}

#[derive(Debug, PartialEq)]
enum Pick {
    Named(usize),
    Default,
}

const CHOSEN_UNAVAILABLE: &str =
    "The chosen microphone is unavailable. Choose another in Dictation settings.";

fn pick_input(wanted: &str, names: &[String]) -> Pick {
    names
        .iter()
        .position(|name| name == wanted)
        .map_or(Pick::Default, Pick::Named)
}

impl Mic {
    pub fn open(screen: bool) -> Result<(Mic, Receiver<Vec<i16>>)> {
        Self::open_device(screen, None, false)
    }
    pub fn open_named(name: Option<String>) -> Result<(Mic, Receiver<Vec<i16>>)> {
        Self::open_device(false, name, true)
    }
    pub fn heard_signal(&self) -> bool {
        self.heard.load(Ordering::Relaxed)
    }
    fn open_device(
        screen: bool,
        name: Option<String>,
        loudest: bool,
    ) -> Result<(Mic, Receiver<Vec<i16>>)> {
        if disabled() {
            bail!("the microphone is turned off for leo (LEO_NO_MICROPHONE is set)");
        }
        let (out_tx, out_rx) = mpsc::sync_channel::<Vec<i16>>(MOST_AUDIO_CHUNKS);
        let (ready_tx, ready_rx) = mpsc::sync_channel::<Result<bool>>(1);
        let stop = Arc::new(AtomicBool::new(false));
        let problem = Arc::new(Mutex::new(None));
        let dropped = Arc::new(AtomicU64::new(0));
        let heard = Arc::new(AtomicBool::new(false));
        let thread = {
            let (stop, problem, dropped, heard) = (
                Arc::clone(&stop),
                Arc::clone(&problem),
                Arc::clone(&dropped),
                Arc::clone(&heard),
            );
            std::thread::Builder::new()
                .name("leo-mic".into())
                .spawn(move || {
                    let (raw_tx, raw_rx) = mpsc::sync_channel::<Vec<f32>>(4096);
                    let mut fell_back = false;
                    let opened = (if let Some(name) = name {
                        cpal::default_host()
                            .input_devices()
                            .map_err(anyhow::Error::from)
                            .and_then(|devices| {
                                let mut devices: Vec<_> = devices.collect();
                                let names: Vec<_> = devices.iter().map(device_name).collect();
                                match pick_input(&name, &names) {
                                    Pick::Named(at) => Ok(devices.swap_remove(at)),
                                    Pick::Default => {
                                        fell_back = true;
                                        find_device(false).map_err(|_| anyhow!(CHOSEN_UNAVAILABLE))
                                    }
                                }
                            })
                    } else {
                        find_device(screen)
                    })
                    .and_then(|device| {
                        build(
                            &device,
                            raw_tx,
                            Arc::clone(&problem),
                            Arc::clone(&dropped),
                            loudest,
                        )
                    });
                    let (stream, rate) = match opened {
                        Ok(opened) => {
                            let _ = ready_tx.send(Ok(fell_back));
                            opened
                        }
                        Err(e) => {
                            let _ = ready_tx.send(Err(e));
                            return;
                        }
                    };
                    let mut resampler = Resampler::new(rate, RATE);
                    let mut converted = Vec::new();
                    let mut seen_dropped = 0;
                    while !stop.load(Ordering::Relaxed) {
                        match raw_rx.recv_timeout(Duration::from_millis(100)) {
                            Ok(chunk) => {
                                if chunk.iter().any(|s| *s != 0.0) {
                                    heard.store(true, Ordering::Relaxed);
                                }
                                converted.clear();
                                let lost = dropped.load(Ordering::Relaxed);
                                if lost > seen_dropped {
                                    converted.resize(
                                        (lost - seen_dropped).min(RATE as u64 * 60) as usize,
                                        0,
                                    );
                                    seen_dropped = lost;
                                }
                                resampler.push(&chunk, &mut converted);
                                if !converted.is_empty()
                                    && !deliver_audio(&out_tx, converted.clone(), &stop)
                                {
                                    break;
                                }
                                converted.clear();
                            }
                            Err(RecvTimeoutError::Timeout) => {}
                            Err(RecvTimeoutError::Disconnected) => break,
                        }
                    }
                    if let Ok(chunk) = raw_rx.recv_timeout(LAST_BLOCK_WAIT) {
                        resampler.push(&chunk, &mut converted);
                    }
                    drop(stream);
                    for chunk in raw_rx.try_iter() {
                        resampler.push(&chunk, &mut converted);
                    }
                    resampler.finish(&mut converted);
                    for part in converted.chunks(RATE as usize * 10) {
                        if !deliver_last_audio(&out_tx, part.to_vec(), LAST_AUDIO_WAIT) {
                            break;
                        }
                    }
                })?
        };
        match ready_rx.recv_timeout(Duration::from_secs(30)) {
            Ok(Ok(fell_back)) => Ok((
                Mic {
                    stop,
                    thread: Some(thread),
                    problem,
                    dropped,
                    heard,
                    fell_back,
                },
                out_rx,
            )),
            Ok(Err(e)) => {
                let _ = thread.join();
                Err(e)
            }
            Err(_) => {
                stop.store(true, Ordering::Relaxed);
                bail!("the microphone did not start within 30 seconds")
            }
        }
    }

    pub fn close(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Drop for Mic {
    fn drop(&mut self) {
        self.close();
    }
}

pub fn microphones() -> Vec<String> {
    if disabled() {
        return Vec::new();
    }
    cpal::default_host()
        .input_devices()
        .map(|devices| devices.take(128).map(|d| device_name(&d)).collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listen_for(seconds: f64) -> Result<Vec<i16>> {
        let (mut mic, rx) = Mic::open(false)?;
        let wanted = (seconds * RATE as f64) as usize;
        let deadline =
            std::time::Instant::now() + Duration::from_secs_f64(seconds) + Duration::from_secs(3);
        let mut heard = Vec::with_capacity(wanted);
        while heard.len() < wanted && std::time::Instant::now() < deadline {
            if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(100)) {
                heard.extend(chunk);
            }
        }
        mic.close();
        if let Some(p) = mic.problem.lock().ok().and_then(|p| p.clone()) {
            bail!(p);
        }
        heard.truncate(wanted);
        Ok(heard)
    }

    #[test]
    fn a_missing_microphone_falls_back_to_the_default() {
        let names: Vec<String> = ["MacBook Pro Microphone", "USB Mic"]
            .map(String::from)
            .into();
        assert_eq!(pick_input("USB Mic", &names), Pick::Named(1));
        assert_eq!(pick_input("usb mic", &names), Pick::Default);
        assert_eq!(pick_input("Unplugged Mic", &names), Pick::Default);
        assert_eq!(pick_input("USB Mic", &[]), Pick::Default);
    }

    #[test]
    fn only_a_headset_without_a_loopback_device_off_windows_blocks_recording() {
        for windows in [false, true] {
            for input in [false, true] {
                for loopback in [false, true] {
                    assert_eq!(
                        headset_blocks(windows, input, loopback),
                        !windows && input && !loopback
                    );
                }
            }
        }
        assert!(headset_blocks(false, true, false));
        assert!(!headset_blocks(true, true, false));
    }

    #[test]
    fn a_full_audio_queue_can_be_stopped_without_dropping_the_receiver() {
        let (tx, _rx) = mpsc::sync_channel(1);
        tx.send(vec![1]).unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&stop);
        let (done, finished) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            let _ = done.send(deliver_audio(&tx, vec![2], &flag));
        });
        assert!(finished.recv_timeout(Duration::from_millis(30)).is_err());
        stop.store(true, Ordering::Relaxed);
        assert!(!finished.recv_timeout(Duration::from_secs(1)).unwrap());
        worker.join().unwrap();
    }

    #[test]
    fn a_full_audio_queue_preserves_the_next_chunk_until_there_is_room() {
        let (tx, rx) = mpsc::sync_channel(1);
        tx.send(vec![1]).unwrap();
        let worker =
            std::thread::spawn(move || deliver_audio(&tx, vec![2], &AtomicBool::new(false)));
        assert_eq!(rx.recv_timeout(Duration::from_secs(1)).unwrap(), vec![1]);
        assert_eq!(rx.recv_timeout(Duration::from_secs(1)).unwrap(), vec![2]);
        assert!(worker.join().unwrap());
    }

    #[test]
    fn system_audio_needs_macos_14_6() {
        assert!(at_least("14.6", (14, 6)));
        assert!(at_least("14.6.1", (14, 6)));
        assert!(at_least("15", (14, 6)));
        assert!(at_least("27.2", (14, 6)));
        assert!(!at_least("14.5", (14, 6)));
        assert!(!at_least("13.7.2", (14, 6)));
        assert!(!at_least("", (14, 6)));
        assert!(!at_least("unknown", (14, 6)));
    }

    fn tone(rate: u32, hz: f64, secs: f64) -> Vec<f32> {
        (0..(rate as f64 * secs) as usize)
            .map(|i| (2.0 * std::f64::consts::PI * hz * i as f64 / rate as f64).sin() as f32 * 0.5)
            .collect()
    }

    fn level(samples: &[i16]) -> f64 {
        let tail = &samples[samples.len() / 4..];
        (tail.iter().map(|s| (*s as f64).powi(2)).sum::<f64>() / tail.len() as f64).sqrt() / 32768.0
    }

    #[test]
    fn the_last_audio_waits_briefly_for_room_and_never_forever() {
        let (tx, rx) = mpsc::sync_channel(1);
        tx.send(vec![1]).unwrap();
        assert!(!deliver_last_audio(&tx, vec![2], Duration::ZERO));
        let reader = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(30));
            (rx.recv().unwrap(), rx.recv().unwrap())
        });
        assert!(deliver_last_audio(&tx, vec![2], Duration::from_secs(1)));
        assert_eq!(reader.join().unwrap(), (vec![1], vec![2]));
    }

    #[test]
    fn finishing_the_resampler_keeps_the_last_real_audio() {
        let mut input = vec![0.0; 4_800];
        input.extend(vec![0.5; 200]);
        let mut r = Resampler::new(48_000, 16_000);
        let mut out = Vec::new();
        r.push(&input, &mut out);
        let before = out.len();
        r.finish(&mut out);
        assert!(out.len() > before);
        assert!((out.len() as i64 - input.len() as i64 / 3).abs() <= 2);
        assert!(out[out.len() - 3..].iter().any(|s| *s > 8_000));
    }

    #[test]
    fn finishing_an_unused_resampler_invents_no_audio() {
        let mut r = Resampler::new(48_000, 16_000);
        let mut out = Vec::new();
        r.finish(&mut out);
        assert!(out.is_empty());
    }

    #[test]
    fn finishing_needs_nothing_at_the_same_rate() {
        let mut r = Resampler::new(16_000, 16_000);
        let mut out = Vec::new();
        r.finish(&mut out);
        assert!(out.is_empty());
    }

    #[test]
    fn speech_frequencies_survive_resampling_from_48_khz() {
        let mut r = Resampler::new(48_000, 16_000);
        let mut out = Vec::new();
        for chunk in tone(48_000, 440.0, 1.0).chunks(480) {
            r.push(chunk, &mut out);
        }
        assert!(
            (out.len() as i64 - 16_000).abs() < 64,
            "{} samples",
            out.len()
        );
        let rms = level(&out);
        assert!((rms - 0.5 / 2f64.sqrt()).abs() < 0.03, "rms {rms}");
    }

    #[test]
    fn sound_above_what_16_khz_can_hold_is_filtered_rather_than_folded_back() {
        let mut r = Resampler::new(48_000, 16_000);
        let mut out = Vec::new();
        r.push(&tone(48_000, 12_000.0, 1.0), &mut out);
        assert!(
            level(&out) < 0.02,
            "a 12 kHz tone leaked through at {}",
            level(&out)
        );
    }

    #[test]
    fn uneven_rates_and_tiny_chunks_keep_time() {
        let mut r = Resampler::new(44_100, 16_000);
        let mut out = Vec::new();
        for chunk in tone(44_100, 300.0, 2.0).chunks(7) {
            r.push(chunk, &mut out);
        }
        assert!(
            (out.len() as i64 - 32_000).abs() < 64,
            "{} samples",
            out.len()
        );
        assert!(level(&out) > 0.3);
    }

    #[test]
    fn the_same_rate_passes_straight_through() {
        let mut r = Resampler::new(16_000, 16_000);
        let mut out = Vec::new();
        r.push(&[0.0, 0.5, -1.0, 2.0], &mut out);
        assert_eq!(out, vec![0, 16384, -32767, 32767]);
    }

    #[test]
    fn hiccups_do_not_stop_a_recording_but_a_lost_device_does() {
        assert!(!fatal(cpal::ErrorKind::Xrun));
        assert!(!fatal(cpal::ErrorKind::DeviceChanged));
        assert!(!fatal(cpal::ErrorKind::RealtimeDenied));
        assert!(fatal(cpal::ErrorKind::DeviceNotAvailable));
    }

    #[test]
    #[ignore = "needs a real audio output device"]
    fn the_screen_device_is_what_the_computer_plays() {
        let device = find_device(true).unwrap();
        eprintln!(
            "screen device: {} (input: {}, built in: {})",
            device_name(&device),
            device.supports_input(),
            records_what_plays()
        );
        if records_what_plays() && screen_device().is_none() {
            assert!(!device.supports_input());
        }
    }

    #[test]
    #[ignore = "needs a real audio output device playing sound"]
    fn what_the_computer_plays_is_heard() {
        let (mut mic, samples) = Mic::open(true).unwrap();
        let until = std::time::Instant::now() + Duration::from_secs(5);
        let mut heard: Vec<i16> = Vec::new();
        while std::time::Instant::now() < until {
            if let Ok(chunk) = samples.recv_timeout(Duration::from_millis(200)) {
                heard.extend(chunk);
            }
        }
        mic.close();
        let peak = heard.iter().map(|s| s.unsigned_abs()).max().unwrap_or(0);
        let rms = (heard.iter().map(|s| (*s as f64).powi(2)).sum::<f64>()
            / heard.len().max(1) as f64)
            .sqrt();
        eprintln!(
            "heard {:.1} s, peak {peak}, rms {rms:.0}, problem {:?}",
            heard.len() as f64 / RATE as f64,
            mic.problem.lock().unwrap()
        );
        assert!(heard.len() as f64 > RATE as f64 * 4.0);
        assert!(peak > 300, "only silence came through");
    }

    #[test]
    #[ignore = "needs a real microphone"]
    fn a_real_microphone_is_heard() {
        let started = std::time::Instant::now();
        let heard = listen_for(3.0).unwrap();
        let peak = crate::session::wav::peak(&heard);
        eprintln!(
            "device {:?}: {} samples ({:.2} s of audio) in {:?}, peak {peak:.3}",
            microphone_name(),
            heard.len(),
            heard.len() as f64 / RATE as f64,
            started.elapsed()
        );
        assert!(heard.len() >= (2.9 * RATE as f64) as usize);
    }

    #[test]
    #[ignore = "needs LEO_TEST_SPEECH_48K and LEO_TEST_SPEECH_OUT files"]
    fn real_speech_at_48_khz_converts_cleanly() {
        let input = std::env::var("LEO_TEST_SPEECH_48K").expect("LEO_TEST_SPEECH_48K");
        let output = std::env::var("LEO_TEST_SPEECH_OUT").expect("LEO_TEST_SPEECH_OUT");
        let bytes = std::fs::read(&input).unwrap();
        let at = bytes.windows(4).position(|w| w == b"data").unwrap() + 8;
        let samples: Vec<f32> = bytes[at..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| i16::from_le_bytes(*b) as f32 / 32768.0)
            .collect();
        let mut r = Resampler::new(48_000, 16_000);
        let mut out = Vec::new();
        for chunk in samples.chunks(470) {
            r.push(chunk, &mut out);
        }
        crate::session::wav::write(std::path::Path::new(&output), &out).unwrap();
        eprintln!(
            "{} samples at 48 kHz -> {} at 16 kHz",
            samples.len(),
            out.len()
        );
    }

    #[test]
    fn channels_are_averaged_into_one() {
        assert_eq!(
            mono(&[0.2f32, 0.4, -1.0, 1.0], 2, false, |s| s),
            vec![0.3f32, 0.0]
        );
        assert_eq!(
            mono(&[16384i16], 1, false, |s| s as f32 / 32768.0),
            vec![0.5]
        );
    }

    #[test]
    fn the_loudest_channel_is_kept_whole() {
        assert_eq!(
            mono(&[0.0f32, 0.4, 0.0, -0.5, 0.0, 0.2], 2, true, |s| s),
            vec![0.4f32, -0.5, 0.2]
        );
        assert_eq!(mono(&[0.5f32, 0.1, 0.3], 2, true, |s| s), vec![0.5f32, 0.3]);
        assert_eq!(mono(&[0.2f32, 0.4], 1, true, |s| s), vec![0.2f32, 0.4]);
    }
}
