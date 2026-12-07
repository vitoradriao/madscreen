use serde::{Deserialize, Serialize};

pub const ULTRA_UPLOAD_HEADROOM_NUM: u64 = 3;
pub const ULTRA_UPLOAD_HEADROOM_DEN: u64 = 4;
pub const ULTRA_MIN_RECOMMENDED_UPLOAD_BPS: u32 = 10_000_000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UploadRecommendation {
    FullUltra,
    LowerCap,
    SuggestStandardOr720p,
    MeasurementUnavailable,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct UploadCapDecision {
    pub cap_bps: u32,
    pub start_bitrate_bps: Option<u32>,
    pub recommendation: UploadRecommendation,
    pub notice: Option<String>,
}

pub fn plan_ultra_cap(ultra_cap_bps: u32, measured_upload_bps: Option<u32>) -> UploadCapDecision {
    let Some(measured) = measured_upload_bps.filter(|&bps| bps > 0) else {
        return UploadCapDecision {
            cap_bps: ultra_cap_bps,
            start_bitrate_bps: None,
            recommendation: UploadRecommendation::MeasurementUnavailable,
            notice: None,
        };
    };
    // Para upload positivo de 1 bps, preserva 1 bps em vez de arredondar 75% para zero.
    let safe_bps = ((u64::from(measured) * ULTRA_UPLOAD_HEADROOM_NUM) / ULTRA_UPLOAD_HEADROOM_DEN)
        .max(1) as u32;
    let cap_bps = ultra_cap_bps.min(safe_bps);
    let (recommendation, notice) = if measured < ULTRA_MIN_RECOMMENDED_UPLOAD_BPS {
        (
            UploadRecommendation::SuggestStandardOr720p,
            Some("Seu upload está abaixo do recomendado para Ultra. Você pode continuar ou escolher o modo padrão ou 720p60.".to_owned()),
        )
    } else if cap_bps < ultra_cap_bps {
        (
            UploadRecommendation::LowerCap,
            Some(format!(
                "O teto da transmissão foi ajustado ao seu upload: {cap_bps} bps."
            )),
        )
    } else {
        (UploadRecommendation::FullUltra, None)
    };
    UploadCapDecision {
        cap_bps,
        start_bitrate_bps: Some(cap_bps),
        recommendation,
        notice,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn measured_upload_sets_cap_and_recommendation() {
        for (measured, expected_cap, recommendation, has_notice) in [
            (
                50_000_000,
                20_000_000,
                UploadRecommendation::FullUltra,
                false,
            ),
            (20_000_000, 15_000_000, UploadRecommendation::LowerCap, true),
            (10_000_000, 7_500_000, UploadRecommendation::LowerCap, true),
            (
                5_000_000,
                3_750_000,
                UploadRecommendation::SuggestStandardOr720p,
                true,
            ),
            (1, 1, UploadRecommendation::SuggestStandardOr720p, true),
        ] {
            let decision = plan_ultra_cap(20_000_000, Some(measured));
            assert_eq!(decision.cap_bps, expected_cap);
            assert_eq!(decision.start_bitrate_bps, Some(expected_cap));
            assert_eq!(decision.recommendation, recommendation);
            assert_eq!(decision.notice.is_some(), has_notice);
        }
    }
    #[test]
    fn unavailable_measurement_preserves_current_cap() {
        for measured in [None, Some(0)] {
            assert_eq!(
                plan_ultra_cap(20_000_000, measured),
                UploadCapDecision {
                    cap_bps: 20_000_000,
                    start_bitrate_bps: None,
                    recommendation: UploadRecommendation::MeasurementUnavailable,
                    notice: None,
                }
            );
        }
    }
}
