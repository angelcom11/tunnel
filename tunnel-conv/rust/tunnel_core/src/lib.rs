//! 터널관리 — 느린 부분만 Rust 로 (tunnel-conv 가 `import tunnel_core` 로 부름)
//!
//! `compile_tags` = ezdxf `ascii_tags_loader` + `tag_compiler` 를 한 번에 (DXF 글자 → DXFTag/DXFVertex 목록).
//! `group_tags` = ezdxf `lldxf.tags.group_tags` (태그 줄 → 개체마다 Tags) · `ext_setup` = `ExtendedTags._setup`
//! (개체 태그 → 하위 클래스·AppData·XDATA·내장 개체로 나누기) — 둘 다 같은 파이썬 태그 개체를 그대로 옮겨 담기만 함.
//! 규칙은 ezdxf 1.4.5 와 한 글자씩 같게 맞춤. 조금이라도 애매하면(이상한 숫자·좌표 순서·잘린 파일 …)
//! `None` 을 돌려주고 파이썬(ezdxf)이 원래대로 읽음 → 결과는 늘 ezdxf 와 같음 (빠르기만 다름).
//!
//! 입력: 파이썬이 `text.encode('utf-8', 'surrogatepass')` 로 만든 바이트
//! (DXF 구조 글자는 모두 ASCII 라 UTF-8 다바이트 글자와 섞이지 않음, 짝 없는 대리 문자도 그대로 되살림)

use pyo3::exceptions::PyValueError;
use pyo3::ffi;
use pyo3::prelude::*;
use pyo3::types::{PyList, PyString, PyTuple};

const T_STR: u8 = 0;
const T_INT: u8 = 1;
const T_FLOAT: u8 = 2;
const OFF: i64 = 1000; // 표 시작 = 그룹 코드 -1000

struct Lines<'a> {
    b: &'a [u8],
    p: usize,
}

impl<'a> Lines<'a> {
    /// 파이썬 텍스트 모드(universal newlines)의 readline 과 같게: \r\n · \r · \n 을 줄 끝으로, 줄 끝 글자는 뺌.
    /// 파일 끝이면 None (빈 줄은 Some(""))
    fn next(&mut self) -> Option<&'a [u8]> {
        if self.p >= self.b.len() {
            return None;
        }
        let s = self.p;
        let b = self.b;
        let mut i = s;
        while i < b.len() {
            match b[i] {
                b'\n' => {
                    self.p = i + 1;
                    return Some(&b[s..i]);
                }
                b'\r' => {
                    self.p = if i + 1 < b.len() && b[i + 1] == b'\n' { i + 2 } else { i + 1 };
                    return Some(&b[s..i]);
                }
                _ => i += 1,
            }
        }
        self.p = b.len();
        Some(&b[s..])
    }
}

/// 파이썬 str.strip() 이 지우는 ASCII 공백
#[inline]
fn py_ws(c: u8) -> bool {
    matches!(c, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c | 0x1c | 0x1d | 0x1e | 0x1f)
}

#[inline]
fn trim(b: &[u8]) -> &[u8] {
    let mut s = 0;
    let mut e = b.len();
    while s < e && py_ws(b[s]) {
        s += 1;
    }
    while e > s && py_ws(b[e - 1]) {
        e -= 1;
    }
    &b[s..e]
}

/// 엄격한 정수: [+-]?[0-9]+ (공백은 앞뒤만). 파이썬 int() 가 같은 값으로 읽는 모양만 받음 — 나머지는 None(파이썬에 맡김)
fn strict_int(b: &[u8]) -> Option<i64> {
    let t = trim(b);
    if t.is_empty() || t.len() > 18 {
        return None;
    }
    let (neg, d) = match t[0] {
        b'-' => (true, &t[1..]),
        b'+' => (false, &t[1..]),
        _ => (false, t),
    };
    if d.is_empty() {
        return None;
    }
    let mut v: i64 = 0;
    for &c in d {
        if !c.is_ascii_digit() {
            return None;
        }
        v = v * 10 + (c - b'0') as i64;
    }
    Some(if neg { -v } else { v })
}

/// 엄격한 실수: [+-]?(d+(.d*)?|.d+)([eE][+-]?d+)? — Rust 와 파이썬 모두 가장 가까운 값으로 반올림(같은 결과)
fn strict_float(b: &[u8]) -> Option<f64> {
    let t = trim(b);
    let n = t.len();
    if n == 0 || n > 64 {
        return None;
    }
    let mut i = 0;
    if t[i] == b'+' || t[i] == b'-' {
        i += 1;
    }
    let s0 = i;
    while i < n && t[i].is_ascii_digit() {
        i += 1;
    }
    let mut digits = i - s0;
    if i < n && t[i] == b'.' {
        i += 1;
        let s1 = i;
        while i < n && t[i].is_ascii_digit() {
            i += 1;
        }
        digits += i - s1;
    }
    if digits == 0 {
        return None;
    }
    if i < n && (t[i] == b'e' || t[i] == b'E') {
        i += 1;
        if i < n && (t[i] == b'+' || t[i] == b'-') {
            i += 1;
        }
        let s2 = i;
        while i < n && t[i].is_ascii_digit() {
            i += 1;
        }
        if i == s2 {
            return None;
        }
    }
    if i != n {
        return None;
    }
    std::str::from_utf8(t).ok()?.parse::<f64>().ok()
}

/// UTF-8(surrogatepass) 바이트 → 파이썬 str
fn pystr<'py>(py: Python<'py>, b: &[u8]) -> PyResult<Bound<'py, PyAny>> {
    unsafe {
        let p = ffi::PyUnicode_DecodeUTF8(b.as_ptr() as *const _, b.len() as ffi::Py_ssize_t, c"surrogatepass".as_ptr());
        Bound::from_owned_ptr_or_err(py, p)
    }
}

struct Ctx<'py> {
    py: Python<'py>,
    tag: Bound<'py, PyAny>,    // DXFTag
    vtx: Bound<'py, PyAny>,    // DXFVertex
    bin: Bound<'py, PyAny>,    // DXFBinaryTag.from_string
    array: Bound<'py, PyAny>,  // array.array
    pyint: Bound<'py, PyAny>,
    pyfloat: Bound<'py, PyAny>,
    new: Bound<'py, PyAny>,    // object.__new__
    k_code: Bound<'py, PyString>,
    k_value: Bound<'py, PyString>,
    d: Bound<'py, PyString>,
}

impl<'py> Ctx<'py> {
    /// DXFTag 만들기 — __init__(self._code = int(code); self._value = value) 와 같은 결과를 파이썬 함수 호출 없이
    fn mk(&self, cls: &Bound<'py, PyAny>, code: i64, value: Bound<'py, PyAny>) -> PyResult<Bound<'py, PyAny>> {
        let o = self.new.call1((cls,))?;
        o.setattr(&self.k_code, code)?;
        o.setattr(&self.k_value, value)?;
        Ok(o)
    }
}

/// 값 하나 → 파이썬 값 (tag_compiler 의 TYPE_TABLE.get(code, str)(value), 0번은 strip)
/// Ok(None) = 파이썬 쪽에서 오류가 났을 자리 → 전체를 파이썬에 맡김
fn single<'py>(c: &Ctx<'py>, ty: u8, code: i64, v: &[u8]) -> PyResult<Option<Bound<'py, PyAny>>> {
    let py = c.py;
    match ty {
        T_INT => {
            if let Some(x) = strict_int(v) {
                return Ok(Some(x.into_pyobject(py)?.into_any()));
            }
            let s = pystr(py, v)?;
            match c.pyint.call1((&s,)) {
                Ok(x) => Ok(Some(x)),
                Err(e) if e.is_instance_of::<PyValueError>(py) => match c.pyfloat.call1((&s,)).and_then(|f| c.pyint.call1((f,))) {
                    Ok(x) => Ok(Some(x)), // ProE: 정수를 실수로 씀
                    Err(_) => Ok(None),
                },
                Err(_) => Ok(None),
            }
        }
        T_FLOAT => {
            if let Some(x) = strict_float(v) {
                return Ok(Some(x.into_pyobject(py)?.into_any()));
            }
            let s = pystr(py, v)?;
            match c.pyfloat.call1((&s,)) {
                Ok(x) => Ok(Some(x)),
                Err(_) => Ok(None),
            }
        }
        _ => {
            if code == 0 {
                // value.strip() — 끝 글자가 ASCII 면 ASCII 공백만 지움, 아니면 파이썬 strip 그대로
                let ascii_edges = v.first().map_or(true, |&f| f < 0x80) && v.last().map_or(true, |&l| l < 0x80);
                if ascii_edges {
                    return Ok(Some(pystr(py, trim(v))?));
                }
                return Ok(Some(pystr(py, v)?.call_method0("strip")?));
            }
            Ok(Some(pystr(py, v)?))
        }
    }
}

/// DXF 글자 → 컴파일된 태그 목록 (ezdxf ascii_tags_loader + tag_compiler 와 같음). 애매하면 None
#[pyfunction]
#[pyo3(signature = (data, types, points, binary, tag, vtx, bin_from_string))]
#[allow(clippy::too_many_arguments)]
fn compile_tags<'py>(
    py: Python<'py>,
    data: &[u8],
    types: Vec<u8>,
    points: Vec<i64>,
    binary: Vec<i64>,
    tag: Bound<'py, PyAny>,
    vtx: Bound<'py, PyAny>,
    bin_from_string: Bound<'py, PyAny>,
) -> PyResult<Option<Bound<'py, PyList>>> {
    let bi = py.import("builtins")?;
    let c = Ctx {
        py,
        tag,
        vtx,
        bin: bin_from_string,
        array: py.import("array")?.getattr("array")?,
        pyint: bi.getattr("int")?,
        pyfloat: bi.getattr("float")?,
        new: bi.getattr("object")?.getattr("__new__")?,
        k_code: pyo3::intern!(py, "_code").clone(),
        k_value: pyo3::intern!(py, "_value").clone(),
        d: pyo3::intern!(py, "d").clone(),
    };
    let tyof = |code: i64| -> u8 {
        let i = code + OFF;
        if i >= 0 && (i as usize) < types.len() { types[i as usize] } else { T_STR }
    };
    let is_point = |code: i64| points.binary_search(&code).is_ok();
    let is_bin = |code: i64| binary.binary_search(&code).is_ok();

    // 1단계 (ascii_tags_loader): 줄 둘씩 → (코드, 값) — 999 주석은 뺌, (0, "EOF") 뒤는 읽지 않음
    let mut raw: Vec<(i64, &[u8])> = Vec::with_capacity(data.len() / 12);
    let mut ln = Lines { b: data, p: 0 };
    loop {
        let Some(cl) = ln.next() else { break };
        let Some(code) = strict_int(cl) else { return Ok(None) }; // 파이썬은 오류 → 파이썬이 같은 오류를 냄
        let Some(v) = ln.next() else { break };
        let eof = code == 0 && v == b"EOF";
        if code != 999 {
            raw.push((code, v));
        }
        if eof {
            break;
        }
    }

    // 2단계 (tag_compiler)
    let out = PyList::empty(py);
    let n = raw.len();
    let mut i = 0;
    while i < n {
        let (code, v) = raw[i];
        if is_point(code) {
            if i + 1 >= n {
                break; // StopIteration → 조용히 끝 (파이썬과 같음)
            }
            let (yc, yv) = raw[i + 1];
            if yc != code + 10 {
                return Ok(None);
            }
            if i + 2 >= n {
                break;
            }
            let (zc, zv) = raw[i + 2];
            let (Some(x), Some(y)) = (strict_float(v), strict_float(yv)) else { return Ok(None) };
            let pt: Bound<'py, PyTuple> = if zc == code + 20 {
                let Some(z) = strict_float(zv) else { return Ok(None) };
                i += 3;
                PyTuple::new(py, [x, y, z])?
            } else {
                i += 2; // z 자리 태그는 다음 차례에 다시 (undo_tag)
                PyTuple::new(py, [x, y])?
            };
            let arr = c.array.call1((&c.d, pt))?;
            out.append(c.mk(&c.vtx, code, arr)?)?;
            continue;
        }
        if is_bin(code) {
            match c.bin.call1((code, pystr(py, v)?)) {
                Ok(t) => out.append(t)?,
                Err(_) => return Ok(None),
            }
            i += 1;
            continue;
        }
        match single(&c, tyof(code), code, v)? {
            Some(val) => out.append(c.mk(&c.tag, code, val)?)?,
            None => return Ok(None),
        }
        i += 1;
    }
    Ok(Some(out))
}

const SUBCLASS: i64 = 100;
const EMBEDDED: i64 = 101;
const APPDATA: i64 = 102;
const XDATA: i64 = 1001;
const EMBEDDED_STR: &str = "Embedded Object";

fn codes_of(py: Python<'_>, tags: &Bound<'_, PyList>) -> PyResult<Vec<i64>> {
    let k = pyo3::intern!(py, "_code");
    let mut v = Vec::with_capacity(tags.len());
    for t in tags.iter() {
        v.push(t.getattr(k)?.extract::<i64>()?);
    }
    Ok(v)
}

/// ezdxf `group_tags(tags, splitcode)` 와 같음 — splitcode 태그마다 새 Tags, 첫 splitcode 앞 태그는 버림
#[pyfunction]
fn group_tags<'py>(py: Python<'py>, tags: Bound<'py, PyList>, splitcode: i64, tags_cls: Bound<'py, PyAny>) -> PyResult<Bound<'py, PyList>> {
    let codes = codes_of(py, &tags)?;
    let out = PyList::empty(py);
    let mut cur: Option<Bound<'py, PyList>> = None;
    for (i, t) in tags.iter().enumerate() {
        if codes[i] == splitcode {
            if let Some(g) = cur.take() {
                out.append(g)?;
            }
            let g = tags_cls.call0()?.downcast_into::<PyList>()?;
            g.append(t)?;
            cur = Some(g);
        } else if let Some(g) = &cur {
            g.append(t)?;
        }
    }
    if let Some(g) = cur {
        out.append(g)?;
    }
    Ok(out)
}

/// 문자열 값 (value 속성) — str 이 아니면 Ok(None), 짝 없는 대리 문자처럼 Rust 문자열로 못 바꾸면 Err(()) = 파이썬에 맡김
fn str_val(py: Python<'_>, t: &Bound<'_, PyAny>) -> PyResult<Result<Option<String>, ()>> {
    let v = t.getattr(pyo3::intern!(py, "value"))?;
    match v.downcast::<PyString>() {
        Ok(s) => Ok(match s.to_cow() {
            Ok(x) => Ok(Some(x.into_owned())),
            Err(_) => Err(()),
        }),
        Err(_) => Ok(Ok(None)),
    }
}

/// ezdxf `ExtendedTags._setup` 과 같음. 돌려줌 (subclasses, appdata, xdata, embedded_objects|None, 오류, 오류 태그)
/// 오류 0 = 없음 · 1 = AppData 닫는 (102, '}') 없음 · 2 = 개체 끝에 예상 밖 태그. None = 파이썬 원래 코드에 맡김
#[pyfunction]
fn ext_setup<'py>(
    py: Python<'py>,
    tags: Bound<'py, PyList>,
    tags_cls: Bound<'py, PyAny>,
    dxftag: Bound<'py, PyAny>,
    app0: usize,
) -> PyResult<Option<(Bound<'py, PyList>, Bound<'py, PyList>, Bound<'py, PyList>, Option<Bound<'py, PyList>>, i32, PyObject)>> {
    let n = tags.len();
    let codes = codes_of(py, &tags)?;
    let item = |i: usize| tags.get_item(i);
    let new_tags = || -> PyResult<Bound<'py, PyList>> { Ok(tags_cls.call0()?.downcast_into::<PyList>()?) };
    // (101, 'Embedded Object') 인가 — 파이썬 tag.value == EMBEDDED_OBJ_STR (str 아니면 다름)
    let is_emb = |i: usize| -> PyResult<Result<bool, ()>> {
        if codes[i] != EMBEDDED {
            return Ok(Ok(false));
        }
        Ok(str_val(py, &item(i)?)?.map(|v| v.as_deref() == Some(EMBEDDED_STR)))
    };
    let subclasses = PyList::empty(py);
    let appdata = PyList::empty(py);
    let xdata = PyList::empty(py);
    let mut emb: Option<Bound<'py, PyList>> = None;
    let none: PyObject = py.None();
    macro_rules! tri {
        ($e:expr) => {
            match $e? {
                Ok(v) => v,
                Err(()) => return Ok(None),
            }
        };
    }
    let mut i = 0usize;
    let mut cur: Option<usize> = None; // 앞 수집이 돌려준 태그 (None = NONE_TAG)

    // 1) 이름 없는 첫 클래스 (AppData 포함)
    let base = new_tags()?;
    while i < n {
        let c = codes[i];
        if c == APPDATA {
            let t = item(i)?;
            let v = t.getattr(pyo3::intern!(py, "value"))?;
            let Ok(vs) = v.downcast::<PyString>() else { return Ok(None) }; // str 아님 → 파이썬이 같은 오류(startswith)
            let Ok(vs) = vs.to_cow() else { return Ok(None) };
            if vs.starts_with('{') {
                let pos = app0 + appdata.len();
                base.append(dxftag.call1((APPDATA, pos))?)?;
                let close2 = format!("{}}}", vs.chars().skip(1).collect::<String>());
                let data = new_tags()?;
                data.append(&t)?;
                i += 1;
                loop {
                    if i >= n {
                        return Ok(Some((subclasses, appdata, xdata, emb, 1, none)));
                    }
                    let u = item(i)?;
                    data.append(&u)?;
                    let c2 = codes[i];
                    i += 1;
                    if c2 == APPDATA {
                        if let Some(x) = tri!(str_val(py, &u)) {
                            if x == "}" || x == close2 {
                                break;
                            }
                        }
                    }
                }
                appdata.append(data)?;
                continue;
            }
        }
        if c == SUBCLASS || c == XDATA || tri!(is_emb(i)) {
            cur = Some(i);
            i += 1;
            break;
        }
        base.append(item(i)?)?;
        i += 1;
    }
    subclasses.append(base)?;

    // 2) 하위 클래스 (100, 이름) …
    while let Some(s) = cur {
        if codes[s] != SUBCLASS {
            break;
        }
        let data = new_tags()?;
        data.append(item(s)?)?;
        cur = None;
        while i < n {
            let c = codes[i];
            if c == SUBCLASS || c == XDATA || tri!(is_emb(i)) {
                cur = Some(i);
                i += 1;
                break;
            }
            data.append(item(i)?)?;
            i += 1;
        }
        subclasses.append(data)?;
    }
    // 3) 내장 개체
    while let Some(s) = cur {
        if !tri!(is_emb(s)) {
            break;
        }
        let e = emb.get_or_insert_with(|| PyList::empty(py)).clone();
        let data = new_tags()?;
        data.append(item(s)?)?;
        cur = None;
        while i < n {
            if codes[i] == XDATA || tri!(is_emb(i)) {
                cur = Some(i);
                i += 1;
                break;
            }
            data.append(item(i)?)?;
            i += 1;
        }
        e.append(data)?;
    }
    // 4) XDATA (늘 끝)
    while let Some(s) = cur {
        if codes[s] != XDATA {
            break;
        }
        let data = new_tags()?;
        data.append(item(s)?)?;
        cur = None;
        while i < n {
            if codes[i] == XDATA {
                cur = Some(i);
                i += 1;
                break;
            }
            data.append(item(i)?)?;
            i += 1;
        }
        xdata.append(data)?;
    }
    match cur {
        Some(s) => Ok(Some((subclasses, appdata, xdata, emb, 2, item(s)?.unbind()))),
        None => Ok(Some((subclasses, appdata, xdata, emb, 0, none))),
    }
}

/// 판 확인용
#[pyfunction]
fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[pymodule]
fn tunnel_core(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(compile_tags, m)?)?;
    m.add_function(wrap_pyfunction!(group_tags, m)?)?;
    m.add_function(wrap_pyfunction!(ext_setup, m)?)?;
    m.add_function(wrap_pyfunction!(version, m)?)?;
    Ok(())
}
