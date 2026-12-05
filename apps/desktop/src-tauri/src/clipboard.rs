//! 系统剪贴板写入：macOS 使用固定系统工具，不经过 WebView 权限或 shell。
use std::io::{self, Write};

/// write_text（写入系统剪贴板）：text 为完整原值，仅通过标准输入交给系统工具。
#[cfg(target_os = "macos")]
pub(crate) fn write_text(text: &str) -> io::Result<()> {
    use std::process::{Command, Stdio};

    let mut child = Command::new("/usr/bin/pbcopy") // 系统复制进程
        .env("LC_ALL", "en_US.UTF-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let input = child.stdin.take().expect("piped clipboard stdin"); // 待写入管道
    write_and_wait(input, text, || child.wait().map(|status| status.success()))
}

/// write_text（写入系统剪贴板）：其他平台未适配时明确失败，不假报成功。
#[cfg(not(target_os = "macos"))]
pub(crate) fn write_text(_text: &str) -> io::Result<()> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "clipboard unavailable"))
}

/// write_and_wait（写入并确认复制完成）：input 为写入管道，text 为完整原值，wait 为退出回执。
#[cfg(any(target_os = "macos", test))]
fn write_and_wait(mut input: impl Write, text: &str, wait: impl FnOnce() -> io::Result<bool>) -> io::Result<()> {
    let written = input.write_all(text.as_bytes()); // 完整内容写入结果
    drop(input); // 先关闭输入，系统复制进程才会结束；失败时也必须回收进程。
    let success = wait()?; // 系统复制进程退出回执
    written?;
    if success {
        Ok(())
    } else {
        Err(io::Error::new(io::ErrorKind::Other, "clipboard write failed"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    /// preserves_exact_text（验证完整文本不裁剪或改写）：仅内存，不触碰系统剪贴板。
    #[test]
    fn preserves_exact_text() {
        for text in ["", "  Provider/模型/完整ID  \n第二行\r\n", "fixture-token-only"] {
            let mut bytes = Vec::new(); // 内存接收内容
            write_and_wait(&mut bytes, text, || Ok(true)).unwrap();
            assert_eq!(bytes, text.as_bytes());
        }
    }

    /// rejects_failed_exit（验证进程失败不能被当成复制成功）。
    #[test]
    fn rejects_failed_exit() {
        assert!(write_and_wait(io::sink(), "fixture", || Ok(false)).is_err());
    }

    /// rejects_wait_failure（验证退出回执缺失不能被当成复制成功）。
    #[test]
    fn rejects_wait_failure() {
        assert!(write_and_wait(io::sink(), "fixture", || Err(io::ErrorKind::Other.into())).is_err());
    }

    /// FailedInput（失败写入管道替身）。
    struct FailedInput;
    impl Write for FailedInput {
        fn write(&mut self, _buf: &[u8]) -> io::Result<usize> {
            Err(io::ErrorKind::BrokenPipe.into())
        }
        fn flush(&mut self) -> io::Result<()> { Ok(()) }
    }

    /// reaps_process_after_write_failure（验证输入失败仍等待回收进程）。
    #[test]
    fn reaps_process_after_write_failure() {
        let waited = Cell::new(false); // 进程回收是否执行
        let result = write_and_wait(FailedInput, "fixture", || {
            waited.set(true);
            Ok(true)
        }); // 写入失败结果
        assert!(result.is_err());
        assert!(waited.get());
    }

    /// ClosedInput（关闭顺序检测管道）：closed 为输入关闭标记。
    struct ClosedInput<'a> { closed: &'a Cell<bool> }
    impl Write for ClosedInput<'_> {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> { Ok(buf.len()) }
        fn flush(&mut self) -> io::Result<()> { Ok(()) }
    }
    impl Drop for ClosedInput<'_> {
        fn drop(&mut self) { self.closed.set(true); }
    }

    /// closes_input_before_wait（验证先关闭输入再等待退出，避免等待 EOF 死锁）。
    #[test]
    fn closes_input_before_wait() {
        let closed = Cell::new(false); // 输入关闭标记
        write_and_wait(ClosedInput { closed: &closed }, "fixture", || {
            assert!(closed.get());
            Ok(true)
        }).unwrap();
    }
}
