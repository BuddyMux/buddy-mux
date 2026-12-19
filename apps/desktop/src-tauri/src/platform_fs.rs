//! 桌面平台路径与私有文件边界；失败时不回退到工作目录或公开权限。
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};

/// 校验平台目录（空值和相对路径不能作为用户数据根）。
fn absolute_directory(value: OsString) -> io::Result<PathBuf> {
    let path = PathBuf::from(value); // 待核验平台目录
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return Err(io::Error::new(io::ErrorKind::NotFound, "user directory unavailable"));
    }
    Ok(path)
}

/// 读取用户目录（不使用当前工作目录兜底）。
pub(crate) fn home_dir() -> io::Result<PathBuf> {
    home_from(|name| std::env::var_os(name))
}

/// 解析用户目录环境（注入读取器便于纯路径测试）。
fn home_from(environment: impl Fn(&str) -> Option<OsString>) -> io::Result<PathBuf> {
    #[cfg(windows)]
    {
        if let Some(home) = environment("USERPROFILE").and_then(|value| absolute_directory(value).ok()) {
            return Ok(home);
        }
        let mut home = environment("HOMEDRIVE").ok_or_else(directory_unavailable)?; // 用户驱动器
        home.push(environment("HOMEPATH").ok_or_else(directory_unavailable)?);
        absolute_directory(home)
    }
    #[cfg(not(windows))]
    {
        absolute_directory(environment("HOME").ok_or_else(directory_unavailable)?)
    }
}

/// 返回稳定的平台目录错误，不包含环境原值。
fn directory_unavailable() -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, "user directory unavailable")
}

/// 解析 WorkBuddy CN 用户级配置目录（用户主目录下 .workbuddy）。
pub(crate) fn workbuddy_config_dir() -> io::Result<PathBuf> {
    workbuddy_dir_from(|name| std::env::var_os(name))
}

/// 解析 WorkBuddy CN 用户级配置文件路径（含 models.json 文件名）。
pub(crate) fn workbuddy_config_path() -> io::Result<PathBuf> {
    Ok(workbuddy_config_dir()?.join("models.json"))
}

/// 解析 WorkBuddy 配置目录，显式覆盖必须是绝对路径。
fn workbuddy_dir_from(environment: impl Fn(&str) -> Option<OsString>) -> io::Result<PathBuf> {
    match environment("WORKBUDDY_CONFIG_DIR") {
        Some(directory) => absolute_directory(directory),
        None => Ok(home_from(environment)?.join(".workbuddy")),
    }
}

/// CodeBuddy CN 用户级配置目录（用户主目录下 .codebuddy）。
pub(crate) fn codebuddy_config_dir() -> io::Result<PathBuf> {
    Ok(home_dir()?.join(".codebuddy"))
}

/// 读取应用数据目录（Windows 使用本地应用数据，不将凭据放入漫游目录）。
pub(crate) fn data_dir() -> io::Result<PathBuf> {
    data_from(|name| std::env::var_os(name))
}

/// 解析平台应用数据路径（读取器注入避免测试修改用户环境）。
fn data_from(environment: impl Fn(&str) -> Option<OsString>) -> io::Result<PathBuf> {
    #[cfg(windows)]
    { Ok(absolute_directory(environment("LOCALAPPDATA").ok_or_else(directory_unavailable)?)?.join("BuddyMux")) }
    #[cfg(target_os = "macos")]
    { Ok(home_from(environment)?.join("Library/Application Support/BuddyMux")) }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    { Ok(home_from(environment)?.join(".local/share/BuddyMux")) }
}

/// 拒绝符号链接、Windows 重解析点、非普通文件和多硬链接文件。
pub(crate) fn assert_regular_file(path: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let metadata = fs::symlink_metadata(path)?; // 不跟随链接的文件信息
        if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.nlink() != 1 {
            return Err(unsafe_file());
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let file = OpenOptions::new().access_mode(0x80) // FILE_READ_ATTRIBUTES，仅检查属性
            .custom_flags(windows::OPEN_REPARSE_POINT | windows::BACKUP_SEMANTICS).open(path)?;
        windows::assert_handle(&file, false)
    }
}

/// 返回稳定的不安全文件错误，不暴露原路径。
fn unsafe_file() -> io::Error { io::Error::new(io::ErrorKind::InvalidInput, "unsafe file") }

/// 保护应用自身的数据目录；不递归更改用户其他目录的 ACL。
pub(crate) fn private_directory(path: &Path) -> io::Result<()> {
    fs::create_dir_all(path)?;
    let metadata = fs::symlink_metadata(path)?; // 数据目录最终节点
    if !metadata.is_dir() || metadata.file_type().is_symlink() { return Err(unsafe_file()); }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700))
    }
    #[cfg(windows)]
    { windows::protect_path(path, true) }
}

/// 保护应用自身的已有凭据文件，不用于用户原始工具配置。
pub(crate) fn private_file(path: &Path) -> io::Result<()> {
    assert_regular_file(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
    }
    #[cfg(windows)]
    { windows::protect_path(path, false) }
}

/// 排他创建私有文件；Windows 在写入任何内容前设置所有者与受保护的当前用户 DACL。
pub(crate) fn create_private_file(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new(); // 私有文件创建选项
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.access_mode(0x4000_0000 | 0x0004_0000 | 0x0008_0000 | 0x80)
            .custom_flags(windows::OPEN_REPARSE_POINT);
    }
    let file = options.open(path)?; // 尚未写入秘密内容的排他文件
    #[cfg(windows)]
    if let Err(error) = windows::protect_handle(&file, false) {
        drop(file);
        let _ = fs::remove_file(path);
        return Err(error);
    }
    Ok(file)
}

#[cfg(windows)]
mod windows {
    use super::*;
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use std::ptr::null_mut;

    pub(super) const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    pub(super) const BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const REPARSE_POINT: u32 = 0x400;
    const DIRECTORY: u32 = 0x10;

    /// Windows 文件身份（布局对应 BY_HANDLE_FILE_INFORMATION）。
    #[repr(C)]
    struct FileInformation {
        attributes: u32,
        creation_time: [u32; 2],
        access_time: [u32; 2],
        write_time: [u32; 2],
        volume_serial: u32,
        size_high: u32,
        size_low: u32,
        links: u32,
        index_high: u32,
        index_low: u32,
    }

    /// 进程用户身份（布局对应 TOKEN_USER 中的 SID_AND_ATTRIBUTES）。
    #[repr(C)]
    struct TokenUser { sid: *mut c_void, attributes: u32 }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcess() -> *mut c_void;
        fn CloseHandle(handle: *mut c_void) -> i32;
        fn LocalFree(memory: *mut c_void) -> *mut c_void;
        fn GetFileInformationByHandle(handle: *mut c_void, information: *mut FileInformation) -> i32;
    }
    #[link(name = "advapi32")]
    extern "system" {
        fn OpenProcessToken(process: *mut c_void, access: u32, token: *mut *mut c_void) -> i32;
        fn GetTokenInformation(token: *mut c_void, class: u32, information: *mut c_void, length: u32, required: *mut u32) -> i32;
        fn ConvertSidToStringSidW(sid: *const c_void, text: *mut *mut u16) -> i32;
        fn ConvertStringSecurityDescriptorToSecurityDescriptorW(text: *const u16, revision: u32, descriptor: *mut *mut c_void, size: *mut u32) -> i32;
        fn GetSecurityDescriptorOwner(descriptor: *const c_void, owner: *mut *mut c_void, defaulted: *mut i32) -> i32;
        fn GetSecurityDescriptorDacl(descriptor: *const c_void, present: *mut i32, dacl: *mut *mut c_void, defaulted: *mut i32) -> i32;
        fn SetSecurityInfo(handle: *mut c_void, object_type: u32, information: u32, owner: *mut c_void, group: *mut c_void, dacl: *mut c_void, sacl: *mut c_void) -> u32;
    }

    /// 令牌句柄自动回收（不包装系统伪句柄）。
    struct Token(*mut c_void);
    impl Drop for Token {
        fn drop(&mut self) {
            // 安全：仅持有 OpenProcessToken 成功返回且尚未关闭的真实句柄。
            unsafe { CloseHandle(self.0); }
        }
    }

    /// 系统 LocalAlloc 内存自动回收（SID 字符串和安全描述符）。
    struct LocalMemory(*mut c_void);
    impl Drop for LocalMemory {
        fn drop(&mut self) {
            // 安全：指针仅来自 Win32 转换接口的 LocalAlloc 分配，且不再被引用。
            unsafe { LocalFree(self.0); }
        }
    }

    /// 对已打开节点核验重解析标记、文件类型及硬链接数量。
    pub(super) fn assert_handle(file: &File, directory: bool) -> io::Result<()> {
        // 安全：结构全为整数，零初始化有效；File 仍拥有有效句柄，系统仅写结构大小范围。
        let mut information: FileInformation = unsafe { zeroed() }; // 句柄文件信息
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut information) } == 0 {
            return Err(io::Error::last_os_error());
        }
        if information.attributes & REPARSE_POINT != 0
            || (information.attributes & DIRECTORY != 0) != directory
            || (!directory && information.links != 1) {
            return Err(unsafe_file());
        }
        Ok(())
    }

    /// 以不跟随重解析点的句柄保护应用自有节点。
    pub(super) fn protect_path(path: &Path, directory: bool) -> io::Result<()> {
        // MAXIMUM_ALLOWED 阻止 SetSecurityInfo 向已有子节点传播 ACL；仅新建子文件继承 OICI。
        // 仍显式要求 WRITE_DAC/WRITE_OWNER/READ_ATTRIBUTES，权限不足时必须失败。
        let access = 0x0004_0000 | 0x0008_0000 | 0x80 | if directory { 0x0200_0000 } else { 0 }; // ACL 专用访问掩码
        let file = OpenOptions::new().access_mode(access)
            .custom_flags(OPEN_REPARSE_POINT | BACKUP_SEMANTICS).open(path)?; // ACL 专用句柄
        protect_handle(&file, directory)
    }

    /// 设置当前进程用户为所有者，禁用 DACL 继承，仅允许该用户完全控制。
    pub(super) fn protect_handle(file: &File, directory: bool) -> io::Result<()> {
        assert_handle(file, directory)?;
        let mut token = null_mut(); // 当前用户查询令牌
        // 安全：输出指针有效；GetCurrentProcess 是无须关闭的进程伪句柄，TOKEN_QUERY=8。
        if unsafe { OpenProcessToken(GetCurrentProcess(), 8, &mut token) } == 0 { return Err(io::Error::last_os_error()); }
        let token = Token(token);
        let mut length = 0; // 令牌身份所需字节数
        // 安全：首次仅查询缓冲区大小，不提供输出缓冲区。
        unsafe { GetTokenInformation(token.0, 1, null_mut(), 0, &mut length); }
        if length < size_of::<TokenUser>() as u32 { return Err(unsafe_file()); }
        let mut identity = vec![0usize; (length as usize + size_of::<usize>() - 1) / size_of::<usize>()]; // 指针对齐的身份缓冲区
        // 安全：缓冲区至少 length 字节并按 usize 对齐，TOKEN_USER=1，令牌在调用期间有效。
        if unsafe { GetTokenInformation(token.0, 1, identity.as_mut_ptr().cast(), length, &mut length) } == 0 {
            return Err(io::Error::last_os_error());
        }
        // 安全：系统已成功写入 TOKEN_USER，缓冲区大小与对齐足够，生命周期覆盖 SID 转换。
        let user = unsafe { &*identity.as_ptr().cast::<TokenUser>() }; // 当前用户 SID
        let mut sid_text = null_mut(); // 系统分配的 SID 字符串
        // 安全：SID 指向仍有效的令牌缓冲区，输出参数有效。
        if unsafe { ConvertSidToStringSidW(user.sid, &mut sid_text) } == 0 { return Err(io::Error::last_os_error()); }
        let sid_memory = LocalMemory(sid_text.cast()); // SID 字符串所有权
        let mut sid_length = 0; // 系统终止字符串长度
        // 安全：成功接口保证分配的是 NUL 结尾 UTF-16 字符串，读取仅到终止符。
        while unsafe { *sid_text.add(sid_length) } != 0 { sid_length += 1; }
        // 安全：已确认上述 SID 字符串有效范围，转换时不延长引用生命周期。
        let sid = String::from_utf16(unsafe { std::slice::from_raw_parts(sid_text, sid_length) }).map_err(|_| unsafe_file())?;
        drop(sid_memory);
        let inheritance = if directory { "OICI" } else { "" }; // 仅目录向新建子节点继承私有权限
        let descriptor_text: Vec<u16> = format!("O:{sid}D:P(A;{inheritance};FA;;;{sid})").encode_utf16().chain(Some(0)).collect(); // 固定结构安全描述符
        let mut descriptor = null_mut(); // 系统分配的安全描述符
        // 安全：输入是 NUL 结尾固定格式 SDDL，SID 只来自系统转换，不接受路径或调用方插值。
        if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(descriptor_text.as_ptr(), 1, &mut descriptor, null_mut()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let descriptor = LocalMemory(descriptor);
        let mut owner = null_mut(); // 描述符所有者 SID
        let mut dacl = null_mut(); // 仅当前用户的访问列表
        let mut present = 0; // DACL 存在标记
        let mut defaulted = 0; // 系统默认值标记
        // 安全：描述符来自成功的系统转换，所有输出参数有效且只在描述符存活时使用。
        if unsafe { GetSecurityDescriptorOwner(descriptor.0, &mut owner, &mut defaulted) } == 0
            || unsafe { GetSecurityDescriptorDacl(descriptor.0, &mut present, &mut dacl, &mut defaulted) } == 0 {
            return Err(io::Error::last_os_error());
        }
        if owner.is_null() || present == 0 || dacl.is_null() { return Err(unsafe_file()); }
        // 安全：File 拥有 WRITE_DAC/WRITE_OWNER；SID/DACL 属于仍有效的描述符。
        // SE_FILE_OBJECT=1，OWNER|DACL|PROTECTED_DACL 禁止继承其他用户权限；不设置递归传播标志。
        let result = unsafe { SetSecurityInfo(file.as_raw_handle(), 1, 0x8000_0005, owner, null_mut(), dacl, null_mut()) }; // 系统权限设置回执
        if result != 0 { return Err(io::Error::from_raw_os_error(result as i32)); }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 缺失、空值与相对 HOME 不允许落到当前工程目录。
    #[test]
    fn rejects_missing_and_relative_home() {
        assert!(home_from(|_| None).is_err());
        assert!(home_from(|_| Some(OsString::new())).is_err());
        assert!(home_from(|_| Some(OsString::from("relative"))).is_err());
    }

    /// 验证用户级模型目录与隔离覆盖，不读取用户文件。
    #[test]
    fn workbuddy_default_and_override() {
        let root = std::env::temp_dir().join("fixture"); // 虚构用户目录
        let home = if cfg!(windows) { "USERPROFILE" } else { "HOME" }; // 平台主目录变量
        assert_eq!(workbuddy_dir_from(|key| (key == home).then(|| root.clone().into_os_string())).unwrap(), root.join(".workbuddy"));
        assert_eq!(workbuddy_dir_from(|key| (key == "WORKBUDDY_CONFIG_DIR").then(|| root.clone().into_os_string())).unwrap(), root);
        assert!(workbuddy_dir_from(|_| Some("relative".into())).is_err());
    }

    /// 验证本机平台目录解析，不改写进程环境或真实用户目录。
    #[test]
    fn accepts_absolute_home() {
        let fixture = std::env::temp_dir(); // 纯路径夹具
        #[cfg(unix)]
        assert_eq!(home_from(|name| (name == "HOME").then(|| fixture.clone().into_os_string())).unwrap(), fixture);
        #[cfg(windows)]
        {
            assert_eq!(home_from(|name| (name == "USERPROFILE").then(|| fixture.clone().into_os_string())).unwrap(), fixture);
            assert_eq!(home_from(|name| match name {
                "HOMEDRIVE" => Some("C:".into()), "HOMEPATH" => Some("\\Users\\fixture".into()), _ => None,
            }).unwrap(), PathBuf::from("C:\\Users\\fixture"));
        }
    }

    /// 平台数据路径只按明确环境值派生，缺失或相对路径均不回退。
    #[test]
    fn resolves_data_directory_without_cwd_fallback() {
        assert!(data_from(|_| None).is_err());
        assert!(data_from(|_| Some("relative".into())).is_err());
        let root = std::env::temp_dir(); // 纯路径根夹具
        let resolved = data_from(|_| Some(root.clone().into_os_string())).unwrap(); // 派生应用目录
        #[cfg(windows)]
        assert_eq!(resolved, root.join("BuddyMux"));
        #[cfg(target_os = "macos")]
        assert_eq!(resolved, root.join("Library/Application Support/BuddyMux"));
        #[cfg(all(not(windows), not(target_os = "macos")))]
        assert_eq!(resolved, root.join(".local/share/BuddyMux"));
    }

    /// Unix 隔离文件保留私有权限与排他创建语义，不修改真实用户权限。
    #[cfg(unix)]
    #[test]
    fn private_files_keep_unix_permissions_and_reject_symlinks() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let directory = std::env::temp_dir().join(format!("buddymux-private-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos())); // 隔离权限夹具
        private_directory(&directory).unwrap();
        let path = directory.join("private"); // 隔离私有文件
        drop(create_private_file(&path).unwrap());
        private_file(&path).unwrap();
        assert_eq!(fs::metadata(&directory).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(create_private_file(&path).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
        let linked = directory.join("linked"); // 隔离符号链接
        symlink(&path, &linked).unwrap();
        assert_eq!(assert_regular_file(&linked).unwrap_err().kind(), io::ErrorKind::InvalidInput);
        assert!(private_file(&linked).is_err());
        fs::remove_dir_all(directory).unwrap();
    }

    /// 隔离夹具验证硬链接不会被作为凭据或原子替换目标接受。
    #[test]
    fn rejects_hardlinks_without_touching_original() {
        let directory = std::env::temp_dir().join(format!("buddymux-platform-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos())); // 唯一隔离夹具
        fs::create_dir(&directory).unwrap();
        let original = directory.join("original"); // 原始隔离文件
        let alias = directory.join("alias"); // 隔离硬链接
        fs::write(&original, "fixture").unwrap();
        assert_regular_file(&original).unwrap();
        fs::hard_link(&original, &alias).unwrap();
        assert_eq!(assert_regular_file(&alias).unwrap_err().kind(), io::ErrorKind::InvalidInput);
        assert_eq!(fs::read(&original).unwrap(), b"fixture");
        fs::remove_dir_all(directory).unwrap();
    }
}
