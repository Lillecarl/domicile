//! The GStreamer pipeline a recording runs: its sources, encoded as AV1 or
//! VP9 on the GPU or VP8 on the CPU, and Opus, muxed into WebM. A microphone
//! is mixed into the sound, or written as a second Opus track.

use std::path::Path;

/// Where a recording's video and sound come from, as `gst-launch` fragments
/// that each end in a source pad.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sources {
    pub video: String,
    /// `None` for a recording without sound.
    pub sound: Option<String>,
    /// `None` for a recording without a microphone.
    pub microphone: Option<Microphone>,
}

/// A microphone a recording records beside its sound.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Microphone {
    /// A `gst-launch` fragment that ends in a source pad.
    pub source: String,
    /// Whether it is written as a track of its own, rather than mixed into
    /// the sound.
    pub own_track: bool,
}

impl Microphone {
    /// A capture stream on the PipeWire source node `node`, by name, or on
    /// the default source when `None`, mixed over live silence.
    ///
    /// - A capture stream rather than a link to the node, so the session
    ///   manager treats it as any app's: it switches a Bluetooth headset to
    ///   the profile with a microphone.
    /// - Over silence, so a linked microphone that never sends leaves a
    ///   silent track rather than one the muxer waits on for its format. A
    ///   stream nothing links, such as on a missing default microphone,
    ///   holds the start instead, which [`crate::recording`] times out.
    /// - It lingers, as [`LINGERS`] does, so an unplugged microphone falls
    ///   silent rather than ends the recording.
    pub fn pipewire(node: Option<&str>, own_track: bool) -> Microphone {
        let stream = "pipewiresrc do-timestamp=true \
                      stream-properties=\"props,node.linger=true,media.type=Audio,media.category=Capture\"";
        let stream = match node {
            Some(node) => format!("{stream} target-object={}", quoted(node)),
            None => stream.to_string(),
        };
        Microphone {
            source: format!(
                "audiotestsrc is-live=true wave=silence ! {RAW_SOUND} ! microphone_bed. \
                 {stream} ! queue ! audioconvert ! audioresample ! {RAW_SOUND} ! microphone_bed. \
                 audiomixer name=microphone_bed latency={MIXER_LATENCY} start-time-selection=first"
            ),
            own_track,
        }
    }
}

impl Sources {
    /// A cast's PipeWire video node, by id, its sound node, by name, and the
    /// microphone recorded beside them.
    pub fn pipewire(
        video_node: u32,
        sound_node: Option<&str>,
        microphone: Option<Microphone>,
    ) -> Sources {
        Sources {
            // `do-timestamp` stamps what the producer left unstamped with the
            // pipeline's running time. `path` takes the node's id, which is
            // what the cast reports; `target-object` takes a serial or a name.
            // The frames are the cast's own buffers, a dmabuf among them,
            // which a copy would bring into system memory.
            video: format!("pipewiresrc path={video_node} {LINGERS} do-timestamp=true"),
            sound: sound_node.map(|node| {
                format!(
                    "pipewiresrc {LINGERS} target-object={} do-timestamp=true",
                    quoted(node)
                )
            }),
            microphone,
        }
    }
}

/// Keeps a stream whose node goes. Otherwise WirePlumber 0.5.18 and later
/// fails it with "target not found", which leaves the file unfinished.
const LINGERS: &str = "stream-properties=\"props,node.linger=true\"";

/// What a frame passes on its way to `vapostproc`. A dmabuf passes as it is.
/// A frame in system memory becomes NV12 on the CPU: `vapostproc` uploads
/// BGRx at a few frames a second near 4K, and NV12 about ten times faster.
const TO_THE_GPU: &str =
    "queue ! videoconvert n-threads=0 ! video/x-raw(memory:DMABuf);video/x-raw,format=NV12";

/// Scales a frame on the GPU, with black at its sides when the size differs in
/// shape, then turns it into the NV12 the encoders take. It is scaled in RGB
/// because Mesa leaves the sides as zeros, which are black in RGB and green in
/// NV12.
const SCALED_ON_THE_GPU: &str = "vapostproc add-borders=true ! \
    capsfilter name=size caps=\"video/x-raw(memory:VAMemory),format={BGRx,RGBx,BGRA,RGBA}\" ! \
    vapostproc ! video/x-raw(memory:VAMemory),format=NV12";

/// The element each video frame passes on its way to the encoder.
pub const FRAMES: &str = "frames";

/// The element after the one that scales each video frame. WebM holds one size
/// of video, so `Recording` has it keep the first frame's.
pub const SIZE: &str = "size";

/// The element the sound passes on its way to the encoder, mixed with the
/// microphone's when the microphone has no track of its own.
pub const SOUND: &str = "sound";

/// The element a microphone on its own track passes on its way to the
/// encoder.
pub const MICROPHONE: &str = "microphone";

/// How long a mixer waits for a late input, in nanoseconds: the desk's sound
/// and a microphone run on separate PipeWire drivers.
const MIXER_LATENCY: u64 = 50_000_000;

/// The raw sound each track or mixer input is converted to.
const RAW_SOUND: &str = "audio/x-raw,channels=2,rate=48000";

/// What encodes a recording's video.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Encoder {
    /// The GPU, through VA-API.
    Gpu(GpuEncoder),
    /// VP8 on the CPU, which falls behind on a stream near 4K.
    Cpu,
}

/// A VA-API encoder, by the codec and the GPU block that runs it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GpuEncoder {
    Av1,
    Av1LowPower,
    Vp9,
    Vp9LowPower,
}

impl GpuEncoder {
    /// Best first: AV1 is the smaller file at the same quality.
    const ALL: [GpuEncoder; 4] = [
        GpuEncoder::Av1,
        GpuEncoder::Av1LowPower,
        GpuEncoder::Vp9,
        GpuEncoder::Vp9LowPower,
    ];

    fn element(self) -> &'static str {
        match self {
            GpuEncoder::Av1 => "vaav1enc",
            GpuEncoder::Av1LowPower => "vaav1lpenc",
            GpuEncoder::Vp9 => "vavp9enc",
            GpuEncoder::Vp9LowPower => "vavp9lpenc",
        }
    }

    fn parser(self) -> &'static str {
        match self {
            GpuEncoder::Av1 | GpuEncoder::Av1LowPower => "av1parse",
            GpuEncoder::Vp9 | GpuEncoder::Vp9LowPower => "vp9parse",
        }
    }
}

impl Encoder {
    /// The best encoder for which `has` finds an element. The VA-API plugin
    /// has an element only for what this machine's GPU encodes.
    pub fn first(has: impl Fn(&str) -> bool) -> Encoder {
        GpuEncoder::ALL
            .into_iter()
            .find(|gpu| has(gpu.element()))
            .map_or(Encoder::Cpu, Encoder::Gpu)
    }

    /// The pipeline from a source's raw frames to encoded ones.
    fn video(self) -> String {
        match self {
            // Constant QP: the default, CBR, picks 1/16 of the raw rate and
            // AMD pads every frame up to it, over 300 Mbit/s near 4K, which
            // players stall on. A golden-frame group of one: the default
            // holds 32 frames, and the capture stalls ~300 ms while they
            // are coded.
            Encoder::Gpu(gpu) => format!(
                "{TO_THE_GPU} ! queue ! {SCALED_ON_THE_GPU} ! queue ! \
                 {} rate-control=cqp key-int-max=240 gf-group-size=1 ! {}",
                gpu.element(),
                gpu.parser(),
            ),
            Encoder::Cpu => format!(
                "queue ! videoconvertscale n-threads=0 add-borders=true ! \
                 capsfilter name={SIZE} caps=\"video/x-raw,format=I420\" ! queue ! \
                 vp8enc deadline=1 cpu-used=8 threads={} end-usage=cq cq-level=10 \
                 target-bitrate=16000000 keyframe-max-dist=240",
                threads(),
            ),
        }
    }
}

/// The pipeline that records `sources` into `file`, its video encoded by
/// `encoder`.
pub fn description(sources: &Sources, encoder: Encoder, file: &Path) -> String {
    // `frames` and `sound` are where `Recording` leaves the pauses out and
    // keeps the timestamps increasing. The file does not hold the pipeline
    // back from playing: its sources are live, so there is nothing to wait
    // for.
    let video = format!(
        "{} ! identity name={FRAMES} ! {} ! queue ! mux.",
        sources.video,
        encoder.video()
    );
    let sound = match (&sources.sound, &sources.microphone) {
        (None, None) => String::new(),
        (Some(sound), None) => track(sound, SOUND),
        (None, Some(microphone)) => track(&microphone.source, SOUND),
        (Some(sound), Some(microphone)) if microphone.own_track => {
            track(sound, SOUND) + &track(&microphone.source, MICROPHONE)
        }
        (Some(sound), Some(microphone)) => mixed(sound, &microphone.source),
    };
    format!(
        "{video}{sound} webmmux name=mux ! filesink async=false location={}",
        quoted(&file.to_string_lossy()),
    )
}

/// `source`'s sound, through the element `name`, as an Opus track.
fn track(source: &str, name: &str) -> String {
    format!(
        " {source} ! identity name={name} ! queue ! audioconvert ! audioresample ! \
         {RAW_SOUND} ! opusenc ! queue ! mux."
    )
}

/// `sound` and `microphone` mixed into one Opus track, through [`SOUND`].
/// Mixed before `SOUND`, where the pauses are left out: the mixer goes by
/// the pipeline's running time, which the pauses do not move back.
fn mixed(sound: &str, microphone: &str) -> String {
    let input = format!("queue ! audioconvert ! audioresample ! {RAW_SOUND} ! mix.");
    format!(
        " {sound} ! {input} {microphone} ! {input} \
         audiomixer name=mix latency={MIXER_LATENCY} start-time-selection=first ! \
         identity name={SOUND} ! \
         queue ! audioconvert ! opusenc ! queue ! mux."
    )
}

/// Encoder threads: the machine's cores, at most 8, past which VP8 gains
/// little. One when the count cannot be read, which still records.
fn threads() -> usize {
    std::thread::available_parallelism().map_or(1, |cores| cores.get().min(8))
}

/// `value` as one `gst-launch` property value.
fn quoted(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

#[cfg(test)]
mod tests {
    use super::*;
    use gstreamer as gst;
    use gstreamer::prelude::*;

    #[test]
    fn the_gpus_av1_encoder_comes_first() {
        assert_eq!(Encoder::first(|_| true), Encoder::Gpu(GpuEncoder::Av1));
        assert_eq!(
            Encoder::first(|element| element == "vavp9lpenc"),
            Encoder::Gpu(GpuEncoder::Vp9LowPower)
        );
    }

    #[test]
    fn without_a_gpu_encoder_the_cpu_encodes_vp8() {
        assert_eq!(Encoder::first(|_| false), Encoder::Cpu);
    }

    #[test]
    fn the_gpu_converts_and_encodes_its_frames() {
        let sources = Sources::pipewire(42, None, None);
        let described = description(
            &sources,
            Encoder::Gpu(GpuEncoder::Av1),
            Path::new("/tmp/a.webm"),
        );

        assert!(described.contains(&format!("{TO_THE_GPU} ! queue ! {SCALED_ON_THE_GPU} ! ")));
        assert!(described.contains("! vaav1enc rate-control=cqp "));
        assert!(described.contains("! av1parse ! queue ! mux."));
        assert!(!described.contains("vp8enc"));
    }

    #[test]
    fn the_gpu_letterboxes_in_rgb_where_what_it_leaves_unpainted_is_black() {
        let (scaled, converted) = SCALED_ON_THE_GPU
            .split_once(" ! vapostproc ! ")
            .expect("a frame is scaled, then converted");

        assert!(scaled.starts_with("vapostproc add-borders=true ! "));
        assert!(scaled.contains(&format!("capsfilter name={SIZE} ")));
        assert!(!scaled.contains("NV12"));
        assert_eq!(converted, "video/x-raw(memory:VAMemory),format=NV12");
    }

    #[test]
    fn the_gpu_codes_each_frame_as_it_comes() {
        let sources = Sources::pipewire(42, None, None);
        let described = description(
            &sources,
            Encoder::Gpu(GpuEncoder::Vp9LowPower),
            Path::new("/tmp/a.webm"),
        );

        assert!(
            described.contains("! vavp9lpenc rate-control=cqp key-int-max=240 gf-group-size=1 ")
        );
    }

    #[test]
    fn a_cast_lends_its_frames_rather_than_copy_them() {
        assert_eq!(
            Sources::pipewire(42, None, None).video,
            format!("pipewiresrc path=42 {LINGERS} do-timestamp=true")
        );
    }

    #[test]
    fn a_source_that_goes_ends_rather_than_fails() {
        let sources = Sources::pipewire(42, Some("domicile-sound-desk"), None);
        let lingers = " stream-properties=\"props,node.linger=true\" ";

        assert!(sources.video.contains(lingers));
        assert!(sources.sound.is_some_and(|sound| sound.contains(lingers)));
    }

    #[test]
    fn a_microphone_that_goes_falls_silent_rather_than_fails() {
        for node in [None, Some("headset")] {
            let microphone = Microphone::pipewire(node, false);

            assert!(microphone.source.contains("\"props,node.linger=true,"));
        }
    }

    #[test]
    fn a_dmabuf_reaches_the_gpu_as_it_is() {
        gst::init().expect("GStreamer starts");
        let chain = gst::parse::bin_from_description(&format!("{TO_THE_GPU} ! fakesink"), true)
            .expect("the chain parses");
        let input = chain.static_pad("sink").expect("the chain takes frames");
        let dmabuf = "video/x-raw(memory:DMABuf),format=DMA_DRM,\
                      drm-format=XR24:0x0100000000000009,width=64,height=48,framerate=60/1";

        assert!(input.query_accept_caps(&dmabuf.parse().expect("the caps parse")));
    }

    #[test]
    fn a_frame_in_system_memory_reaches_the_gpu_as_nv12() {
        gst::init().expect("GStreamer starts");
        let pipeline = gst::parse::launch(&format!(
            "videotestsrc num-buffers=1 ! video/x-raw,format=BGRx,width=64,height=48 ! \
             {TO_THE_GPU} ! fakesink name=gpu"
        ))
        .expect("the chain parses")
        .downcast::<gst::Pipeline>()
        .expect("a launched description is a pipeline");
        pipeline
            .set_state(gst::State::Playing)
            .expect("the chain plays");
        let ended = pipeline
            .bus()
            .expect("a pipeline has a bus")
            .timed_pop_filtered(
                gst::ClockTime::from_seconds(10),
                &[gst::MessageType::Eos, gst::MessageType::Error],
            )
            .expect("the frame passes within 10 s");
        let caps = pipeline
            .by_name("gpu")
            .and_then(|sink| sink.static_pad("sink"))
            .and_then(|pad| pad.current_caps());
        pipeline
            .set_state(gst::State::Null)
            .expect("the chain stops");

        assert!(matches!(ended.view(), gst::MessageView::Eos(_)));
        let caps = caps.expect("the frame reached the GPU's side");
        assert_eq!(
            caps.structure(0).and_then(|s| s.get::<&str>("format").ok()),
            Some("NV12")
        );
        assert!(caps
            .features(0)
            .is_some_and(|features| features.contains("memory:SystemMemory")));
    }

    #[test]
    fn the_cpu_converts_its_frames_on_every_core() {
        let sources = Sources::pipewire(42, None, None);
        let described = description(&sources, Encoder::Cpu, Path::new("/tmp/a.webm"));

        assert!(described.contains("videoconvertscale n-threads=0 "));
        assert!(described.contains("! vp8enc "));
    }

    #[test]
    fn a_cast_without_sound_records_video_alone() {
        let sources = Sources::pipewire(42, None, None);
        let described = description(&sources, Encoder::Cpu, Path::new("/tmp/a.webm"));

        assert!(described.starts_with("pipewiresrc path=42 "));
        assert!(described.contains(" ! identity name=frames ! "));
        assert!(!described.contains("opusenc"));
        assert!(described.ends_with("filesink async=false location=\"/tmp/a.webm\""));
    }

    #[test]
    fn a_cast_with_sound_records_its_sound_node_by_name() {
        let sources = Sources::pipewire(42, Some("domicile-sound-desk"), None);
        let described = description(&sources, Encoder::Cpu, Path::new("/tmp/a.webm"));

        assert!(described.contains(&format!(
            "pipewiresrc {LINGERS} target-object=\"domicile-sound-desk\""
        )));
        assert!(described.contains(" ! identity name=sound ! "));
        assert!(described.contains("opusenc ! queue ! mux."));
    }

    #[test]
    fn the_default_microphone_is_a_capture_stream_on_no_node() {
        let microphone = Microphone::pipewire(None, false);

        assert!(microphone.source.contains(
            " pipewiresrc do-timestamp=true \
             stream-properties=\"props,node.linger=true,media.type=Audio,media.category=Capture\" \
             ! queue ! "
        ));
    }

    #[test]
    fn a_microphone_is_mixed_over_silence_so_a_silent_one_holds_nothing_up() {
        let microphone = Microphone::pipewire(None, false);

        assert!(microphone
            .source
            .starts_with("audiotestsrc is-live=true wave=silence ! "));
        assert!(microphone.source.ends_with(&format!(
            " audiomixer name=microphone_bed latency={MIXER_LATENCY} start-time-selection=first"
        )));
    }

    #[test]
    fn a_named_microphone_is_a_capture_stream_on_its_node() {
        let microphone = Microphone::pipewire(Some("alsa_input.usb-mic"), true);

        assert!(microphone
            .source
            .contains("media.category=Capture\" target-object=\"alsa_input.usb-mic\" ! "));
        assert!(microphone.own_track);
    }

    #[test]
    fn a_microphone_without_sound_is_the_sound_track() {
        let sources = Sources::pipewire(42, None, Some(Microphone::pipewire(None, true)));
        let described = description(&sources, Encoder::Cpu, Path::new("/tmp/a.webm"));

        assert!(described.contains("start-time-selection=first ! identity name=sound ! "));
        assert!(!described.contains("name=mix "));
        assert!(!described.contains("identity name=microphone"));
    }

    #[test]
    fn a_microphone_is_mixed_into_the_sound() {
        let sources = Sources::pipewire(
            42,
            Some("domicile-sound-desk"),
            Some(Microphone::pipewire(None, false)),
        );
        let described = description(&sources, Encoder::Cpu, Path::new("/tmp/a.webm"));

        assert!(described
            .contains("target-object=\"domicile-sound-desk\" do-timestamp=true ! queue ! "));
        assert!(described.contains("name=microphone_bed latency="));
        assert!(described.contains(&format!(" audiomixer name=mix latency={MIXER_LATENCY} ")));
        assert!(described.contains(" ! identity name=sound ! "));
        assert_eq!(described.matches("opusenc").count(), 1);
    }

    #[test]
    fn a_microphone_on_its_own_track_is_encoded_apart() {
        let sources = Sources::pipewire(
            42,
            Some("domicile-sound-desk"),
            Some(Microphone::pipewire(None, true)),
        );
        let described = description(&sources, Encoder::Cpu, Path::new("/tmp/a.webm"));

        assert!(described
            .contains("\"domicile-sound-desk\" do-timestamp=true ! identity name=sound ! "));
        assert!(described.contains("start-time-selection=first ! identity name=microphone ! "));
        assert!(!described.contains("name=mix "));
        assert_eq!(described.matches("opusenc").count(), 2);
    }

    #[test]
    fn a_file_name_with_quotes_stays_one_value() {
        let sources = Sources::pipewire(1, None, None);
        let described = description(&sources, Encoder::Cpu, Path::new("/tmp/say \"hi\".webm"));

        assert!(described.ends_with("location=\"/tmp/say \\\"hi\\\".webm\""));
    }
}
