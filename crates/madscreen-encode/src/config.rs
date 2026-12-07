use crate::{EncodeError, Result, backend::BackendKind, nvenc_sys as sys};
use serde::Serialize;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum VideoCodec {
    #[default]
    H264,
    Hevc,
    Av1,
}
impl VideoCodec {
    pub fn guid(self) -> sys::GUID {
        match self {
            Self::H264 => sys::NV_ENC_CODEC_H264_GUID,
            Self::Hevc => sys::NV_ENC_CODEC_HEVC_GUID,
            Self::Av1 => sys::NV_ENC_CODEC_AV1_GUID,
        }
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Preset {
    #[default]
    P1,
    P2,
    P3,
    P4,
    P5,
    P6,
    P7,
}
impl Preset {
    pub fn guid(self) -> sys::GUID {
        match self {
            Self::P1 => sys::NV_ENC_PRESET_P1_GUID,
            Self::P2 => sys::NV_ENC_PRESET_P2_GUID,
            Self::P3 => sys::NV_ENC_PRESET_P3_GUID,
            Self::P4 => sys::NV_ENC_PRESET_P4_GUID,
            Self::P5 => sys::NV_ENC_PRESET_P5_GUID,
            Self::P6 => sys::NV_ENC_PRESET_P6_GUID,
            Self::P7 => sys::NV_ENC_PRESET_P7_GUID,
        }
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum NvencTuning {
    #[default]
    UltraLowLatency,
    LowLatency,
}
impl NvencTuning {
    pub fn native(self) -> sys::NV_ENC_TUNING_INFO {
        match self {
            Self::UltraLowLatency => sys::NV_ENC_TUNING_INFO_ULTRA_LOW_LATENCY,
            Self::LowLatency => sys::NV_ENC_TUNING_INFO_LOW_LATENCY,
        }
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub enum MultiPass {
    #[default]
    Disabled,
    QuarterRes,
    FullRes,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct FrameRate {
    pub num: u32,
    pub den: u32,
}
impl FrameRate {
    pub fn new(num: u32, den: u32) -> Result<Self> {
        if num == 0 || den == 0 || u64::from(num) > 1000 * u64::from(den) {
            return Err(EncodeError::InvalidConfig(
                "FPS deve estar em (0, 1000] e denominador > 0",
            ));
        }
        Ok(Self { num, den })
    }
    pub fn as_f64(self) -> f64 {
        f64::from(self.num) / f64::from(self.den)
    }
}
#[derive(Clone, Copy, Debug, Serialize)]
pub struct IntraRefresh {
    pub period: u32,
    pub count: u32,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
pub enum H264Profile {
    #[default]
    High,
    Main,
    ConstrainedBaseline,
}
#[derive(Clone, Debug, Serialize)]
pub struct EncoderConfig {
    pub codec: VideoCodec,
    /// Nível NVENC para H.264; None seleciona o nível automaticamente.
    pub h264_level: Option<u32>,
    pub h264_profile: H264Profile,
    pub width: u32,
    pub height: u32,
    pub fps: FrameRate,
    pub bitrate_bps: u32,
    pub vbv_frames: u32,
    pub preset: Preset,
    pub multipass: MultiPass,
    pub nvenc_tuning: NvencTuning,
    pub lookahead_depth: u16,
    pub temporal_aq: bool,
    /// Laboratory spatial AQ; disabled by default.
    pub spatial_aq: bool,
    pub readback_metrics: bool,
    /// Delayed staging readback for FFmpeg backends; remains opt-in until measured.
    pub async_readback: bool,
    /// App-wide compatibility tuning switch. Explicit CLI A/B overrides are ignored when false.
    pub compat_tuning: bool,
    /// None uses the compatibility policy; Some(1..=8) is a laboratory override.
    pub compat_vbv_frames: Option<u32>,
    /// Laboratory override for delayed readback on compatibility backends.
    pub async_readback_override: Option<bool>,
    /// Laboratory override for the x264 screen preset at <=30 fps.
    pub x264_screen_preset_override: Option<bool>,
    pub intra_refresh: Option<IntraRefresh>,
}
impl Default for EncoderConfig {
    fn default() -> Self {
        Self {
            codec: VideoCodec::H264,
            h264_level: None,
            h264_profile: H264Profile::ConstrainedBaseline,
            width: 1920,
            height: 1080,
            fps: FrameRate { num: 144, den: 1 },
            bitrate_bps: 18_000_000,
            vbv_frames: 1,
            preset: Preset::P1,
            multipass: MultiPass::Disabled,
            nvenc_tuning: NvencTuning::UltraLowLatency,
            lookahead_depth: 0,
            temporal_aq: false,
            spatial_aq: false,
            readback_metrics: false,
            async_readback: false,
            compat_tuning: true,
            compat_vbv_frames: None,
            async_readback_override: None,
            x264_screen_preset_override: None,
            intra_refresh: None,
        }
    }
}
impl EncoderConfig {
    /// Teto do nivel efetivo. High sem nivel explicito conserva a escolha automatica
    /// do driver; CB/Main sem nivel usam o mesmo planejador limitado a 3.1..5.2.
    pub fn h264_bitrate_limit(&self) -> Option<(u32, u32)> {
        if self.codec != VideoCodec::H264 {
            return None;
        }
        let level = self.h264_level.or_else(|| {
            (self.h264_profile != H264Profile::High)
                .then(|| {
                    madscreen_ipc::resolution::h264_level(
                        self.width,
                        self.height,
                        self.fps.as_f64(),
                    )
                })
                .flatten()
        })?;
        let base = madscreen_ipc::resolution::h264_max_bitrate_bps(level)?;
        let max_bps = if self.h264_profile == H264Profile::High {
            base / 4 * 5
        } else {
            base
        };
        Some((level, max_bps))
    }

    /// Defesa antes de abrir/reconfigurar qualquer backend, sem trocar o perfil.
    /// Retorna pedido/efetivo somente quando houve clamp.
    pub fn clamp_h264_bitrate(&mut self) -> Option<(u32, u32)> {
        let (level, max_bps) = self.h264_bitrate_limit()?;
        // Fixar o nivel inferido impede o driver de escolher outro limite por dimensoes.
        self.h264_level = Some(level);
        if self.bitrate_bps <= max_bps {
            return None;
        }
        let requested = self.bitrate_bps;
        self.bitrate_bps = max_bps;
        tracing::warn!(requested_bps=requested, effective_bps=max_bps, level_idc=level,
            profile=?self.h264_profile,
            "Bitrate pedido excede o teto do perfil/nivel H.264; aplicando limite antes de iniciar ou reconfigurar o encoder");
        Some((requested, max_bps))
    }

    pub fn validate(&self) -> Result<()> {
        FrameRate::new(self.fps.num, self.fps.den)?;
        if self.lookahead_depth > 32 {
            return Err(EncodeError::InvalidConfig("lookahead_depth exige 0..=32"));
        }
        if self
            .compat_vbv_frames
            .is_some_and(|frames| !(1..=8).contains(&frames))
        {
            return Err(EncodeError::InvalidConfig("compat_vbv_frames exige 1..=8"));
        }
        if self.codec == VideoCodec::H264
            && self.h264_level.is_some_and(|level| {
                !i32::try_from(level).is_ok_and(|level| {
                    matches!(
                        level,
                        sys::NV_ENC_LEVEL_H264_1
                            | sys::NV_ENC_LEVEL_H264_11
                            | sys::NV_ENC_LEVEL_H264_12
                            | sys::NV_ENC_LEVEL_H264_13
                            | sys::NV_ENC_LEVEL_H264_2
                            | sys::NV_ENC_LEVEL_H264_21
                            | sys::NV_ENC_LEVEL_H264_22
                            | sys::NV_ENC_LEVEL_H264_3
                            | sys::NV_ENC_LEVEL_H264_31
                            | sys::NV_ENC_LEVEL_H264_32
                            | sys::NV_ENC_LEVEL_H264_4
                            | sys::NV_ENC_LEVEL_H264_41
                            | sys::NV_ENC_LEVEL_H264_42
                            | sys::NV_ENC_LEVEL_H264_5
                            | sys::NV_ENC_LEVEL_H264_51
                            | sys::NV_ENC_LEVEL_H264_52
                            | sys::NV_ENC_LEVEL_H264_60
                            | sys::NV_ENC_LEVEL_H264_61
                            | sys::NV_ENC_LEVEL_H264_62
                    )
                })
            })
        {
            return Err(EncodeError::InvalidConfig("nível H.264 inválido"));
        }
        if self.width == 0
            || self.height == 0
            || self.width > 16384
            || self.height > 16384
            || self.width % 2 != 0
            || self.height % 2 != 0
        {
            return Err(EncodeError::InvalidConfig(
                "NV12 exige dimensões pares, entre 2 e 16384",
            ));
        }
        if self.bitrate_bps == 0 || self.vbv_frames == 0 || self.vbv_bits()? == 0 {
            return Err(EncodeError::InvalidConfig(
                "bitrate e VBV devem ser positivos",
            ));
        }
        if let Some(i) = self.intra_refresh {
            if i.count == 0 || i.period <= i.count {
                return Err(EncodeError::InvalidConfig(
                    "intra-refresh exige 0 < count < period",
                ));
            }
        }
        Ok(())
    }
    pub fn vbv_bits(&self) -> Result<u32> {
        if self.fps.num == 0 || self.fps.den == 0 {
            return Err(EncodeError::InvalidConfig("FPS inválido"));
        }
        let bits =
            u128::from(self.bitrate_bps) * u128::from(self.fps.den) * u128::from(self.vbv_frames)
                / u128::from(self.fps.num);
        u32::try_from(bits).map_err(|_| EncodeError::InvalidConfig("VBV excede u32"))
    }
    /// Reserva conservadora para AU intra; erro explícito em vez de realocação se excedida.
    pub fn au_capacity(&self) -> usize {
        (self.width as usize * self.height as usize * 4).max(1024 * 1024)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct UltraDecision {
    pub active: bool,
    pub reason: &'static str,
}

struct UltraNvenc {
    preset: Option<Preset>,
    h264_profile: Option<H264Profile>,
    nvenc_tuning: Option<NvencTuning>,
    vbv_frames: Option<u32>,
    spatial_aq: Option<bool>,
    temporal_aq: Option<bool>,
    multipass: Option<MultiPass>,
    lookahead_depth: Option<u16>,
}
// Definidos pela varredura em corpus de jogo: docs/bench/ultra-nvenc-sweep-jogo-2026-12-06.md
const ULTRA_NVENC: UltraNvenc = UltraNvenc {
    preset: Some(Preset::P4),
    h264_profile: Some(H264Profile::High),
    nvenc_tuning: None,
    vbv_frames: None,
    spatial_aq: None,
    temporal_aq: None,
    multipass: None,
    lookahead_depth: None,
};

fn apply_ultra_nvenc(base: &EncoderConfig, overrides: &UltraNvenc) -> EncoderConfig {
    let mut effective = base.clone();
    if let Some(value) = overrides.preset {
        effective.preset = value;
    }
    if effective.codec == VideoCodec::H264 {
        if let Some(value) = overrides.h264_profile {
            effective.h264_profile = value;
        }
    }
    if let Some(value) = overrides.nvenc_tuning {
        effective.nvenc_tuning = value;
    }
    if let Some(value) = overrides.vbv_frames {
        effective.vbv_frames = value;
    }
    if let Some(value) = overrides.spatial_aq {
        effective.spatial_aq = value;
    }
    if let Some(value) = overrides.temporal_aq {
        effective.temporal_aq = value;
    }
    if let Some(value) = overrides.multipass {
        effective.multipass = value;
    }
    if let Some(value) = overrides.lookahead_depth {
        effective.lookahead_depth = value;
    }
    effective
}

pub fn ultra_overrides(kind: BackendKind, base: &EncoderConfig) -> (EncoderConfig, UltraDecision) {
    if kind == BackendKind::Nvenc {
        let effective = apply_ultra_nvenc(base, &ULTRA_NVENC);
        (
            effective,
            UltraDecision {
                active: true,
                reason: "suportado",
            },
        )
    } else {
        (
            base.clone(),
            UltraDecision {
                active: false,
                reason: "Ultra indisponível neste encoder",
            },
        )
    }
}

/// The compatibility policy is applied after backend selection, before opening it.
pub fn compatibility_backend(kind: BackendKind) -> bool {
    matches!(
        kind,
        BackendKind::X264 | BackendKind::Qsv | BackendKind::Mf | BackendKind::OpenH264
    )
}

pub fn compat_tuning_from_value(value: Option<&str>) -> bool {
    !value.is_some_and(|value| value.eq_ignore_ascii_case("off"))
}

/// Read the process-wide return switch once for all AutoEncoder callers.
pub fn compat_tuning_enabled() -> bool {
    static ENABLED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ENABLED.get_or_init(|| {
        let value = std::env::var("MADSCREEN_COMPAT_TUNING").ok();
        compat_tuning_from_value(value.as_deref())
    })
}

pub fn effective_config(kind: BackendKind, requested: &EncoderConfig) -> EncoderConfig {
    let mut effective = requested.clone();
    effective.async_readback = false;
    // Live real com AMF (RX 9070 XT, 12/nov): o Map síncrono levou 25–55 ms com o jogo na GPU e
    // a live ficou em 28–45 FPS; com o Map em ~2,5 ms voltou a 60. `--no-async-readback` desliga.
    if requested.compat_tuning && kind == BackendKind::Amf {
        effective.async_readback = requested.async_readback_override.unwrap_or(true);
    }
    if requested.compat_tuning && compatibility_backend(kind) {
        effective.async_readback = requested.async_readback_override.unwrap_or(true);
        if matches!(kind, BackendKind::X264 | BackendKind::Qsv) {
            // Four frames is the owner's provisional compatibility default;
            // A/B with a real viewer remains pending.
            effective.vbv_frames = requested.compat_vbv_frames.unwrap_or(4);
        }
    }
    effective
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ultra_is_only_enabled_for_nvenc() {
        let base = EncoderConfig {
            preset: Preset::P7,
            multipass: MultiPass::FullRes,
            lookahead_depth: 16,
            temporal_aq: true,
            ..Default::default()
        };
        let (nvenc, decision) = ultra_overrides(BackendKind::Nvenc, &base);
        assert_eq!(
            decision,
            UltraDecision {
                active: true,
                reason: "suportado"
            }
        );
        assert_eq!(nvenc.preset, Preset::P4);
        assert_eq!(nvenc.h264_profile, H264Profile::High);
        assert_eq!(nvenc.temporal_aq, base.temporal_aq);

        let av1_base = EncoderConfig {
            codec: VideoCodec::Av1,
            ..base.clone()
        };
        let (av1_nvenc, av1_decision) = ultra_overrides(BackendKind::Nvenc, &av1_base);
        assert!(av1_decision.active);
        assert_eq!(av1_nvenc.preset, Preset::P4);
        assert_eq!(av1_nvenc.h264_profile, av1_base.h264_profile);
        for kind in [BackendKind::Amf, BackendKind::Qsv, BackendKind::X264] {
            let (config, decision) = ultra_overrides(kind, &base);
            assert_eq!(
                decision,
                UltraDecision {
                    active: false,
                    reason: "Ultra indisponível neste encoder"
                }
            );
            assert_eq!(format!("{config:?}"), format!("{base:?}"));
        }
    }
    #[test]
    fn ultra_applies_only_specified_overrides() {
        let base = EncoderConfig::default();
        let overrides = UltraNvenc {
            preset: Some(Preset::P7),
            h264_profile: None,
            ..ULTRA_NVENC
        };
        let effective = apply_ultra_nvenc(&base, &overrides);
        let mut expected = base;
        expected.preset = Preset::P7;
        assert_eq!(format!("{effective:?}"), format!("{expected:?}"));
    }
    #[test]
    fn laboratory_lookahead_and_vbv() -> Result<()> {
        let mut config = EncoderConfig {
            fps: FrameRate::new(60, 1)?,
            bitrate_bps: 20_000_000,
            lookahead_depth: 33,
            ..Default::default()
        };
        assert!(config.validate().is_err());
        config.lookahead_depth = 16;
        config.validate()?;
        config.vbv_frames = 30;
        assert_eq!(config.vbv_bits()?, 10_000_000);
        config.vbv_frames = 60;
        assert_eq!(config.vbv_bits()?, 20_000_000);
        Ok(())
    }
    #[test]
    fn compatibility_policy_preserves_nvenc_amf_and_rolls_back() -> Result<()> {
        let base = EncoderConfig::default();
        for kind in [BackendKind::Nvenc, BackendKind::Amf] {
            let effective = effective_config(kind, &base);
            assert_eq!(effective.vbv_frames, base.vbv_frames);
            assert_eq!(effective.async_readback, kind == BackendKind::Amf);
        }
        let amf_opt_out = EncoderConfig {
            async_readback_override: Some(false),
            ..base.clone()
        };
        assert!(!effective_config(BackendKind::Amf, &amf_opt_out).async_readback);
        assert!(!effective_config(BackendKind::Nvenc, &amf_opt_out).async_readback);
        for kind in [BackendKind::X264, BackendKind::Qsv] {
            let mut effective = effective_config(kind, &base);
            assert_eq!(effective.vbv_frames, 4);
            assert!(effective.async_readback);
            effective.bitrate_bps = 9_000_000;
            effective.validate()?;
            assert_eq!(effective.vbv_frames, 4);
            assert_eq!(effective.vbv_bits()?, 250_000);
        }
        for kind in [BackendKind::Mf, BackendKind::OpenH264] {
            let effective = effective_config(kind, &base);
            assert_eq!(effective.vbv_frames, 1);
            assert!(effective.async_readback);
        }
        let rollback = EncoderConfig {
            compat_tuning: false,
            compat_vbv_frames: Some(6),
            async_readback_override: Some(true),
            ..base.clone()
        };
        for kind in [
            BackendKind::Amf,
            BackendKind::X264,
            BackendKind::Qsv,
            BackendKind::Mf,
            BackendKind::OpenH264,
        ] {
            let effective = effective_config(kind, &rollback);
            assert_eq!(effective.vbv_frames, 1);
            assert!(!effective.async_readback);
        }
        let override_config = EncoderConfig {
            compat_vbv_frames: Some(6),
            async_readback_override: Some(false),
            ..base
        };
        assert_eq!(
            effective_config(BackendKind::X264, &override_config).vbv_frames,
            6
        );
        assert!(!effective_config(BackendKind::X264, &override_config).async_readback);
        for bad in [0, 9] {
            let invalid = EncoderConfig {
                compat_vbv_frames: Some(bad),
                ..override_config.clone()
            };
            assert!(invalid.validate().is_err());
        }
        Ok(())
    }
    #[test]
    fn delayed_readback_is_opt_in() {
        assert!(!EncoderConfig::default().async_readback);
    }
    #[test]
    fn h264_bitrate_limits_cover_cb_main_high_and_every_level() {
        for (level, base) in [
            (31, 14_000_000),
            (32, 20_000_000),
            (40, 20_000_000),
            (41, 50_000_000),
            (42, 50_000_000),
            (50, 135_000_000),
            (51, 240_000_000),
            (52, 240_000_000),
        ] {
            for profile in [
                H264Profile::ConstrainedBaseline,
                H264Profile::Main,
                H264Profile::High,
            ] {
                let limit = if profile == H264Profile::High {
                    base / 4 * 5
                } else {
                    base
                };
                let mut c = EncoderConfig {
                    h264_level: Some(level),
                    h264_profile: profile,
                    bitrate_bps: limit + 1,
                    ..Default::default()
                };
                assert_eq!(c.h264_bitrate_limit(), Some((level, limit)));
                assert_eq!(c.clamp_h264_bitrate(), Some((limit + 1, limit)));
                assert_eq!(c.bitrate_bps, limit);
                assert_eq!(c.clamp_h264_bitrate(), None);
                c.bitrate_bps = limit - 1;
                assert_eq!(c.clamp_h264_bitrate(), None);
            }
        }
    }
    #[test]
    fn auto_cb_main_pin_level_and_clamp_but_high_auto_and_other_codecs_are_preserved() {
        for profile in [H264Profile::ConstrainedBaseline, H264Profile::Main] {
            let mut c = EncoderConfig {
                width: 1280,
                height: 720,
                fps: FrameRate { num: 30, den: 1 },
                h264_profile: profile,
                ..Default::default()
            };
            assert_eq!(c.clamp_h264_bitrate(), Some((18_000_000, 14_000_000)));
            assert_eq!(c.h264_level, Some(31));
            c.bitrate_bps = 18_000_000; // subida posterior nao pode desfazer o limite.
            assert_eq!(c.clamp_h264_bitrate(), Some((18_000_000, 14_000_000)));
        }
        let mut high = EncoderConfig {
            width: 1280,
            height: 720,
            fps: FrameRate { num: 30, den: 1 },
            h264_profile: H264Profile::High,
            ..Default::default()
        };
        assert_eq!(high.clamp_h264_bitrate(), None);
        assert_eq!(high.h264_level, None);
        assert_eq!(high.bitrate_bps, 18_000_000);
        high.h264_level = Some(31);
        assert_eq!(high.clamp_h264_bitrate(), Some((18_000_000, 17_500_000)));
        high.codec = VideoCodec::Hevc;
        high.bitrate_bps = 18_000_000;
        assert_eq!(high.clamp_h264_bitrate(), None);
        high.codec = VideoCodec::Av1;
        assert_eq!(high.clamp_h264_bitrate(), None);
    }
    #[test]
    fn validation_and_rational_vbv() -> Result<()> {
        let mut c = EncoderConfig::default();
        c.validate()?;
        assert_eq!(c.vbv_bits()?, 125000);
        c.fps = FrameRate::new(60000, 1001)?;
        c.bitrate_bps = 12_000_000;
        assert_eq!(c.vbv_bits()?, 200200);
        c.vbv_frames = 2;
        assert_eq!(c.vbv_bits()?, 400400);
        c.width = 1919;
        assert!(c.validate().is_err());
        assert!(FrameRate::new(0, 1).is_err());
        assert!(FrameRate::new(1, 0).is_err());
        c.width = 1920;
        c.vbv_frames = u32::MAX;
        assert!(c.validate().is_err());
        Ok(())
    }
    #[test]
    fn guid_values() {
        fn hex(guid: sys::GUID) -> String {
            let mut bytes = [0u8; 16];
            bytes[..4].copy_from_slice(&guid.Data1.to_be_bytes());
            bytes[4..6].copy_from_slice(&guid.Data2.to_be_bytes());
            bytes[6..8].copy_from_slice(&guid.Data3.to_be_bytes());
            bytes[8..].copy_from_slice(&guid.Data4);
            bytes.iter().map(|b| format!("{b:02x}")).collect()
        }
        assert_eq!(
            hex(VideoCodec::H264.guid()),
            "6bc827624e634ca4aa851e50f321f6bf"
        );
        assert_eq!(
            hex(VideoCodec::Hevc.guid()),
            "790cdc8845224d7b9425bda9975f7603"
        );
        assert_eq!(
            hex(VideoCodec::Av1.guid()),
            "0a3522890aa74759862d5d15cd16d254"
        );
        assert_eq!(hex(Preset::P1.guid()), "fc0a8d3e45f84cf880c7298871590ebf");
        assert_eq!(hex(Preset::P2.guid()), "f581cfb888d6438193f0df13f9c27dab");
        assert_eq!(hex(Preset::P3.guid()), "368501103a07441f94d53670631f91f6");
        assert_eq!(hex(Preset::P4.guid()), "90a7b826df064862b9d2cd6d73a08681");
        assert_eq!(hex(Preset::P5.guid()), "21c6e6b4297a4cba998fb6cbde72ade3");
        assert_eq!(hex(Preset::P6.guid()), "8e75c27962994ab683020b215a335cf5");
        assert_eq!(hex(Preset::P7.guid()), "84848c126f714c13931b53e283f57974");
    }
}
