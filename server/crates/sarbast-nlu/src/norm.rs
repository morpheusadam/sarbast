//! Text normalisation: a display form (digits to ASCII, marks stripped, letters kept) and a fold
//! form for matching (letter variants unified, Latin lower-cased and de-accented).

/// Display form: Persian and Arabic-Indic digits become ASCII, Arabic separators become ASCII
/// punctuation, tatweel, diacritics and bidi marks are dropped, ZWNJ and NBSP become spaces.
/// Letters are kept as typed, so reasons and descriptions read naturally.
pub fn display(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\u{06F0}'..='\u{06F9}' => out.push((b'0' + (c as u32 - 0x06F0) as u8) as char),
            '\u{0660}'..='\u{0669}' => out.push((b'0' + (c as u32 - 0x0660) as u8) as char),
            '\u{066B}' => out.push('.'),
            '\u{066C}' | '\u{060C}' => out.push(','),
            '\u{061F}' => out.push('?'),
            '\u{061B}' => out.push(';'),
            '\u{0640}'
            | '\u{064B}'..='\u{065F}'
            | '\u{0670}'
            | '\u{200D}'
            | '\u{200E}'
            | '\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2066}'..='\u{2069}'
            | '\u{FEFF}' => {}
            '\u{200C}' | '\u{00A0}' | '\u{202F}' | '\t' | '\n' | '\r' => out.push(' '),
            '\u{2019}' | '\u{2018}' | '\u{02BC}' => out.push('\''),
            '\u{00AB}' | '\u{00BB}' | '\u{201C}' | '\u{201D}' => out.push('"'),
            _ => out.push(c),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Fold form used for every comparison. Arabic and Persian letter variants collapse
/// (ي ى ی, ك ک, ة ه, hamza forms), Kurdish letters map to their Persian base
/// (ە is dropped, ۆ to و, ێ to ی, ڕ to ر, ڵ to ل), similar-sounding Arabic letters unify
/// (ص ث to س, ض ذ ظ to ز, ط to ت, ع to ا) and Latin text is lower-cased and de-accented.
pub fn fold(text: &str) -> String {
    let shown = display(text);
    let mut out = String::with_capacity(shown.len());
    for c in shown.chars().flat_map(char::to_lowercase) {
        match c {
            '\u{0307}' | 'ە' | 'ء' => {}
            'ي' | 'ى' | 'ی' | 'ێ' => out.push('ی'),
            'ك' | 'ک' => out.push('ک'),
            'ۆ' | 'ؤ' => out.push('و'),
            'ڵ' => out.push('ل'),
            'ڕ' => out.push('ر'),
            'ڤ' => out.push('ف'),
            'ة' | 'ۀ' | 'ہ' | 'ھ' => out.push('ه'),
            'أ' | 'إ' | 'آ' | 'ٱ' | 'ئ' | 'ع' => out.push('ا'),
            'ص' | 'ث' => out.push('س'),
            'ض' | 'ذ' | 'ظ' => out.push('ز'),
            'ط' => out.push('ت'),
            'ç' => out.push('c'),
            'ş' => out.push('s'),
            'ğ' => out.push('g'),
            'ı' => out.push('i'),
            'ö' | 'ô' => out.push('o'),
            'ü' | 'û' | 'ù' => out.push('u'),
            'é' | 'è' | 'ê' | 'ë' => out.push('e'),
            'à' | 'â' | 'ä' => out.push('a'),
            'î' | 'ï' => out.push('i'),
            'ÿ' => out.push('y'),
            _ => out.push(c),
        }
    }
    out
}

/// Script-level language evidence for a display string.
pub struct Script {
    /// `ckb`, `fa` or `ar` when any Arabic-script letter is present.
    pub arabic_locale: Option<&'static str>,
    pub arabic_words: usize,
    pub latin_words: usize,
}

pub fn script(shown: &str) -> Script {
    let (mut ckb, mut fa, mut ar) = (false, false, false);
    let (mut aw, mut lw) = (0usize, 0usize);
    for w in shown.split_whitespace() {
        let (mut has_ar, mut has_lat) = (false, false);
        for c in w.chars() {
            match c {
                'ە' | 'ۆ' | 'ێ' | 'ڵ' | 'ڕ' | 'ڤ' => {
                    ckb = true;
                    has_ar = true;
                }
                'ة' | 'ي' | 'ك' | 'أ' | 'إ' | 'ى' | 'ؤ' | 'ئ' => {
                    ar = true;
                    has_ar = true;
                }
                'پ' | 'چ' | 'ژ' | 'گ' => {
                    fa = true;
                    has_ar = true;
                }
                '\u{0600}'..='\u{06FF}' | '\u{0750}'..='\u{077F}' if c.is_alphabetic() => {
                    has_ar = true
                }
                _ if c.is_alphabetic() => has_lat = true,
                _ => {}
            }
        }
        if has_ar {
            aw += 1;
        } else if has_lat {
            lw += 1;
        }
    }
    let arabic_locale = if aw == 0 {
        None
    } else if ckb {
        Some("ckb")
    } else if fa {
        Some("fa")
    } else if ar {
        Some("ar")
    } else {
        Some("fa")
    };
    Script {
        arabic_locale,
        arabic_words: aw,
        latin_words: lw,
    }
}

/// Levenshtein distance over chars.
pub fn lev(a: &str, b: &str) -> usize {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    if a.is_empty() {
        return b.len();
    }
    if b.is_empty() {
        return a.len();
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut cur = vec![i + 1];
        for (j, cb) in b.iter().enumerate() {
            let cost = usize::from(ca != cb);
            cur.push((prev[j] + cost).min(prev[j + 1] + 1).min(cur[j] + 1));
        }
        prev = cur;
    }
    prev[b.len()]
}
