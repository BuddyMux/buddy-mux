//! 系统剪贴板写入：macOS 使用固定系统工具，Windows 使用原生 Unicode 接口，不经过 shell。
use std::io;
#[cfg(any(target_os = "macos", test))]
use std::io::Write;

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
#[cfg(not(any(target_os = "macos", windows)))]
pub(crate) fn write_text(_text: &str) -> io::Result<()> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "clipboard unavailable"))
}

/// 编码 Windows 文本（保留空格换行，拒绝会造成内容截断的内嵌 NUL）。
#[cfg(any(windows, test))]
fn unicode_text(text: &str) -> io::Result<Vec<u16>> {
    if text.contains('\0') { return Err(io::Error::new(io::ErrorKind::InvalidInput, "clipboard text contains NUL")); }
    Ok(text.encode_utf16().chain(Some(0)).collect())
}

/// 写入 Windows 系统剪贴板（内存仅在系统接管成功后转移所有权）。
#[cfg(windows)]
pub(crate) fn write_text(text: &str) -> io::Result<()> {
    windows::write_text(text)
}

#[cfg(windows)]
mod windows {
    use super::*;
    use std::ffi::c_void;
    use std::ptr::null_mut;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(window: *mut c_void) -> i32;
        fn CloseClipboard() -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(format: u32, memory: *mut c_void) -> *mut c_void;
        fn CreateWindowExW(style: u32, class: *const u16, title: *const u16, window_style: u32, x: i32, y: i32, width: i32, height: i32, parent: *mut c_void, menu: *mut c_void, instance: *mut c_void, parameter: *mut c_void) -> *mut c_void;
        fn DestroyWindow(window: *mut c_void) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
        fn GlobalLock(memory: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(memory: *mut c_void) -> i32;
        fn GlobalFree(memory: *mut c_void) -> *mut c_void;
        fn GetLastError() -> u32;
        fn SetLastError(error: u32);
    }

    /// 剪贴板窗口所有权（用消息窗口作为非空所有者，不显示界面）。
    struct Window(*mut c_void);
    impl Drop for Window {
        fn drop(&mut self) {
            // 安全：窗口由当前调用线程创建，未转移所有权。
            unsafe { DestroyWindow(self.0); }
        }
    }
    /// 剪贴板打开状态自动归还。
    struct Clipboard;
    impl Drop for Clipboard {
        fn drop(&mut self) {
            // 安全：仅在 OpenClipboard 成功后构造；每次成功打开只关闭一次。
            unsafe { CloseClipboard(); }
        }
    }
    /// 可移动全局内存；系统接管成功前由调用方负责释放。
    struct Memory { handle: *mut c_void, locked: bool }
    impl Drop for Memory {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                if self.locked {
                    // 安全：写入错误路径仍持有本次锁，先归还锁再释放未转移内存。
                    unsafe { GlobalUnlock(self.handle); }
                }
                // 安全：仅持有未交给剪贴板的 GlobalAlloc 内存。
                unsafe { GlobalFree(self.handle); }
            }
        }
    }

    pub(super) fn write_text(text: &str) -> io::Result<()> {
        let encoded = unicode_text(text)?; // 含结尾 NUL 的完整 UTF-16 文本
        let size = encoded.len().checked_mul(std::mem::size_of::<u16>()).ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "clipboard text too large"))?;
        // 安全：GMEM_MOVEABLE=2，字节数经溢出检查，失败返回空指针。
        let mut memory = Memory { handle: unsafe { GlobalAlloc(2, size) }, locked: false }; // 尚未转交的全局内存
        if memory.handle.is_null() { return Err(io::Error::last_os_error()); }
        // 安全：内存句柄有效，GlobalLock 返回至少 size 字节的可写地址。
        let destination = unsafe { GlobalLock(memory.handle) }; // 锁定后的目标缓冲区
        if destination.is_null() { return Err(io::Error::last_os_error()); }
        memory.locked = true;
        // 安全：目标分配大小等于 UTF-16 缓冲区大小，两块内存不重叠。
        unsafe { std::ptr::copy_nonoverlapping(encoded.as_ptr(), destination.cast::<u16>(), encoded.len()); }
        // 安全：清除旧错误，以区分 GlobalUnlock 的“锁计数已归零”与失败；只解锁一次。
        unsafe { SetLastError(0); }
        let unlocked = unsafe { GlobalUnlock(memory.handle) }; // 解锁结果
        if unlocked == 0 {
            // 安全：读取当前线程最后错误，不访问调用方内存。
            let error = unsafe { GetLastError() }; // 解锁错误码
            if error != 0 { return Err(io::Error::from_raw_os_error(error as i32)); }
        }
        memory.locked = false;
        let class: Vec<u16> = "STATIC".encode_utf16().chain(Some(0)).collect(); // 系统自带窗口类
        // 安全：类名 NUL 结尾；HWND_MESSAGE=-3 创建隐藏消息窗口，其他参数为空或零。
        let window = Window(unsafe { CreateWindowExW(0, class.as_ptr(), class.as_ptr(), 0, 0, 0, 0, 0, -3isize as *mut c_void, null_mut(), null_mut(), null_mut()) });
        if window.0.is_null() { return Err(io::Error::last_os_error()); }
        // 安全：所有者窗口由当前线程创建且仍存活，成功后由 Clipboard 负责关闭。
        if unsafe { OpenClipboard(window.0) } == 0 { return Err(io::Error::last_os_error()); }
        let clipboard = Clipboard; // 当前调用独占的剪贴板
        // 安全：当前线程已成功打开剪贴板且具有非空所有者。
        if unsafe { EmptyClipboard() } == 0 { return Err(io::Error::last_os_error()); }
        // 安全：CF_UNICODETEXT=13，内存已解锁并含 NUL；成功才由系统接管所有权。
        if unsafe { SetClipboardData(13, memory.handle) }.is_null() { return Err(io::Error::last_os_error()); }
        memory.handle = null_mut();
        drop(clipboard);
        Ok(())
    }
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

    /// Windows UTF-16 编码保持完整文本且只有一个结尾 NUL，不访问真实剪贴板。
    #[test]
    fn encodes_unicode_text_without_trimming() {
        for text in ["", "  Provider/模型/完整ID😀  \n第二行\r\n", "fixture-token-only"] {
            let encoded = unicode_text(text).unwrap(); // 纯内存编码结果
            assert_eq!(encoded.last(), Some(&0));
            assert_eq!(String::from_utf16(&encoded[..encoded.len() - 1]).unwrap(), text);
        }
        assert!(unicode_text("before\0after").is_err());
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
