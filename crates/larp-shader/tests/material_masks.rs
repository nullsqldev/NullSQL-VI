//! `CS_GenerateMaterialMasks` (f0c91b4d2578f5bf) decodes the G-buffer's specular
//! color as x^2 * (2 - x^2): `v_fma_f32 v24, -v39, v39, 2.0` times
//! `v_mul_legacy_f32 v7, v39, v39` in the title's code, for each channel.
//! Ray Reconstruction's guide conversion (`larp-gpu` `rr/convert.rs`)
//! decodes the same texture.
//!
//! Here, not in `src/`: a test there would change the key of every kept translation.

use std::path::Path;

#[test]
fn material_masks_square_the_specular_before_the_decode() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../shaders/replace");
    if !dir.is_dir() {
        return; // vodka-rdna uses the release pack.
    }
    let text = std::fs::read_to_string(dir.join("f0c91b4d2578f5bf.compute.hlsl")).unwrap();
    // mad(-x, x, 2) is 2 - x^2: the decode subtracts the squared texel.
    let line = "float3 c = (tint.xyz * tint.xyz) * mad(-tint.xyz, tint.xyz, 2.0);";
    assert_eq!(text.matches(line).count(), 1, "{line}");
}
