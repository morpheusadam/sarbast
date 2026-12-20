//! Server-side metadata strip for attached images (Fast-Input N2).
//!
//! The device already removes EXIF before upload; the server does not trust that. Hand-written, no
//! crate: JPEG drops APP1 (Exif, XMP), APP13 (Photoshop/IPTC) and comments; PNG drops `eXIf`,
//! text chunks and `tIME`; WebP drops `EXIF` and `XMP ` chunks and clears the matching flags.
//! Colour profiles (ICC) and the pixel data are never touched. A file that cannot be walked to the
//! end is kept byte for byte from the point it stops making sense (the file store still checks the
//! magic bytes), so a damaged tail never turns into a refused upload.

/// Remove location, camera and author metadata from `bytes` of type `mime`. Other types pass through.
pub fn strip(mime: &str, bytes: &[u8]) -> Vec<u8> {
    match mime {
        "image/jpeg" => strip_jpeg(bytes),
        "image/png" => strip_png(bytes),
        "image/webp" => strip_webp(bytes),
        _ => bytes.to_vec(),
    }
}

fn strip_jpeg(b: &[u8]) -> Vec<u8> {
    if b.len() < 4 || b[0] != 0xFF || b[1] != 0xD8 {
        return b.to_vec();
    }
    let mut out = Vec::with_capacity(b.len());
    out.extend_from_slice(&b[..2]);
    let mut i = 2;
    while i + 1 < b.len() {
        if b[i] != 0xFF {
            break; // not a marker: keep the rest as is
        }
        let m = b[i + 1];
        if m == 0xFF {
            i += 1; // fill byte
            continue;
        }
        // markers without a length field
        if m == 0x01 || (0xD0..=0xD8).contains(&m) {
            out.extend_from_slice(&b[i..i + 2]);
            i += 2;
            continue;
        }
        if m == 0xD9 || m == 0xDA {
            break; // end of image / start of scan: the rest is entropy-coded data
        }
        if i + 4 > b.len() {
            break;
        }
        let len = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
        if len < 2 || i + 2 + len > b.len() {
            break;
        }
        let drop = matches!(m, 0xE1 | 0xED | 0xFE);
        if !drop {
            out.extend_from_slice(&b[i..i + 2 + len]);
        }
        i += 2 + len;
    }
    out.extend_from_slice(&b[i.min(b.len())..]);
    out
}

fn strip_png(b: &[u8]) -> Vec<u8> {
    const SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    if b.len() < 8 || b[..8] != SIG {
        return b.to_vec();
    }
    let mut out = Vec::with_capacity(b.len());
    out.extend_from_slice(&b[..8]);
    let mut i = 8;
    while i + 8 <= b.len() {
        let len = u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]) as usize;
        let kind = &b[i + 4..i + 8];
        let Some(end) = i.checked_add(12).and_then(|x| x.checked_add(len)) else {
            break;
        };
        if end > b.len() {
            break;
        }
        let drop = matches!(kind, b"eXIf" | b"tEXt" | b"zTXt" | b"iTXt" | b"tIME");
        if !drop {
            out.extend_from_slice(&b[i..end]);
        }
        i = end;
    }
    out.extend_from_slice(&b[i.min(b.len())..]);
    out
}

fn strip_webp(b: &[u8]) -> Vec<u8> {
    if b.len() < 12 || &b[..4] != b"RIFF" || &b[8..12] != b"WEBP" {
        return b.to_vec();
    }
    let mut body = Vec::with_capacity(b.len());
    let mut i = 12;
    let mut clean = true;
    while i + 8 <= b.len() {
        let kind = &b[i..i + 4];
        let len = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]) as usize;
        let padded = len + (len & 1);
        let Some(end) = i.checked_add(8).and_then(|x| x.checked_add(padded)) else {
            clean = false;
            break;
        };
        if end > b.len() {
            clean = false;
            break;
        }
        if kind == b"EXIF" || kind == b"XMP " {
            i = end;
            continue;
        }
        let start = body.len();
        body.extend_from_slice(&b[i..end]);
        if kind == b"VP8X" && len >= 1 {
            body[start + 8] &= !(0x08 | 0x04);
        }
        i = end;
    }
    if !clean {
        body.extend_from_slice(&b[i.min(b.len())..]);
    }
    let size = (4 + body.len()) as u32;
    let mut out = Vec::with_capacity(12 + body.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(&body);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn jpeg_with_exif() -> Vec<u8> {
        let mut v = vec![0xFF, 0xD8];
        // APP0 JFIF (kept)
        v.extend_from_slice(&[0xFF, 0xE0, 0x00, 0x06, b'J', b'F', b'I', b'F']);
        // APP1 Exif with a fake GPS string (dropped)
        v.extend_from_slice(&[0xFF, 0xE1, 0x00, 0x0C]);
        v.extend_from_slice(b"Exif\0\0GPS!!");
        // APP2 ICC (kept)
        v.extend_from_slice(&[0xFF, 0xE2, 0x00, 0x06, b'I', b'C', b'C', b'1']);
        // COM (dropped)
        v.extend_from_slice(&[0xFF, 0xFE, 0x00, 0x05, b'a', b'b', b'c']);
        // SOS + data + EOI (kept)
        v.extend_from_slice(&[0xFF, 0xDA, 0x00, 0x02, 0x11, 0x22, 0xFF, 0xE1, 0xFF, 0xD9]);
        v
    }

    fn has(hay: &[u8], needle: &[u8]) -> bool {
        hay.windows(needle.len()).any(|w| w == needle)
    }

    #[test]
    fn jpeg_drops_exif_and_comment_keeps_icc_and_scan() {
        let out = strip("image/jpeg", &jpeg_with_exif());
        assert!(!has(&out, b"Exif"), "exif gone");
        assert!(!has(&out, b"GPS!!"));
        assert!(has(&out, b"JFIF") && has(&out, b"ICC1"), "profiles stay");
        assert!(
            out.ends_with(&[0x11, 0x22, 0xFF, 0xE1, 0xFF, 0xD9]),
            "scan data untouched"
        );
        assert_eq!(&out[..2], &[0xFF, 0xD8]);
    }

    #[test]
    fn jpeg_without_metadata_is_unchanged_and_idempotent() {
        let once = strip("image/jpeg", &jpeg_with_exif());
        assert_eq!(strip("image/jpeg", &once), once);
    }

    fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut v = (data.len() as u32).to_be_bytes().to_vec();
        v.extend_from_slice(kind);
        v.extend_from_slice(data);
        v.extend_from_slice(&[0, 0, 0, 0]);
        v
    }

    #[test]
    fn png_drops_text_and_exif_chunks_only() {
        let mut v = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        v.extend(chunk(b"IHDR", &[0; 13]));
        v.extend(chunk(b"tEXt", b"Author\0Somebody"));
        v.extend(chunk(b"eXIf", b"MM\0*GPS"));
        v.extend(chunk(b"iCCP", b"profile"));
        v.extend(chunk(b"IDAT", b"pixels"));
        v.extend(chunk(b"IEND", b""));
        let out = strip("image/png", &v);
        assert!(!has(&out, b"Somebody") && !has(&out, b"GPS"));
        assert!(has(&out, b"iCCP") && has(&out, b"pixels") && has(&out, b"IEND"));
        assert!(out.len() < v.len());
    }

    #[test]
    fn truncated_files_pass_through_unchanged() {
        let fake_png = [
            0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, b'I', b'H', b'D', b'R', 1,
            1, 1, 1,
        ];
        assert_eq!(strip("image/png", &fake_png), fake_png.to_vec());
        let cut = [0xFF, 0xD8, 0xFF, 0xE1, 0x7F, 0xFF, 1, 2, 3];
        assert_eq!(strip("image/jpeg", &cut), cut.to_vec());
    }

    #[test]
    fn webp_drops_exif_xmp_and_fixes_flags_and_size() {
        let mut body = Vec::new();
        body.extend_from_slice(b"VP8X");
        body.extend_from_slice(&10u32.to_le_bytes());
        body.extend_from_slice(&[0x08 | 0x04 | 0x10, 0, 0, 0, 1, 0, 0, 1, 0, 0]);
        body.extend_from_slice(b"EXIF");
        body.extend_from_slice(&3u32.to_le_bytes());
        body.extend_from_slice(b"gps\0"); // 3 bytes + 1 pad
        body.extend_from_slice(b"XMP ");
        body.extend_from_slice(&2u32.to_le_bytes());
        body.extend_from_slice(b"xy");
        body.extend_from_slice(b"VP8 ");
        body.extend_from_slice(&4u32.to_le_bytes());
        body.extend_from_slice(b"data");
        let mut v = b"RIFF".to_vec();
        v.extend_from_slice(&((4 + body.len()) as u32).to_le_bytes());
        v.extend_from_slice(b"WEBP");
        v.extend_from_slice(&body);
        let out = strip("image/webp", &v);
        assert!(!has(&out, b"EXIF") && !has(&out, b"XMP ") && !has(&out, b"gps"));
        assert!(has(&out, b"VP8 ") && has(&out, b"data"));
        assert_eq!(
            out[20], 0x10,
            "alpha flag stays, exif and xmp flags cleared"
        );
        let size = u32::from_le_bytes([out[4], out[5], out[6], out[7]]) as usize;
        assert_eq!(size + 8, out.len(), "RIFF size matches");
    }

    #[test]
    fn pdf_is_not_touched() {
        let pdf = b"%PDF-1.4 hello".to_vec();
        assert_eq!(strip("application/pdf", &pdf), pdf);
    }
}
