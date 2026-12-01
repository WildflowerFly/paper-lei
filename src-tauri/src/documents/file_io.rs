use super::authorization::DiskVersion;
use std::{
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Path, PathBuf},
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, GetDriveTypeW, GetFileInformationByHandle,
    GetFinalPathNameByHandleW, GetVolumeInformationW, GetVolumePathNameW,
};

pub enum SaveMode {
    Overwrite,
    CreateNew,
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().chain(Some(0)).collect()
}

fn native_result(result: i32) -> io::Result<()> {
    if result == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

pub fn snapshot_file(mut file: &File) -> io::Result<(DiskVersion, Vec<u8>)> {
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok((file_version(file, &bytes)?, bytes))
}

fn file_version(file: &File, bytes: &[u8]) -> io::Result<DiskVersion> {
    let mut information = BY_HANDLE_FILE_INFORMATION::default();
    native_result(unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut information) })?;
    Ok(DiskVersion {
        file_id: format!(
            "{}:{}:{}",
            information.dwVolumeSerialNumber, information.nFileIndexHigh, information.nFileIndexLow
        ),
        hash: blake3::hash(bytes).to_hex().to_string(),
        length: bytes.len() as u64,
        modified: file.metadata()?.last_write_time(),
    })
}

fn validate_local_ntfs(path: &Path) -> io::Result<PathBuf> {
    let canonical = fs::canonicalize(path)?;
    for ancestor in path.ancestors() {
        if fs::symlink_metadata(ancestor)?.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(io::Error::other("Reparse points are unsupported"));
        }
    }
    let mut volume = vec![0u16; 32768];
    native_result(unsafe {
        GetVolumePathNameW(
            wide(&canonical).as_ptr(),
            volume.as_mut_ptr(),
            volume.len() as u32,
        )
    })?;
    if unsafe { GetDriveTypeW(volume.as_ptr()) } != 3 {
        return Err(io::Error::other("Only fixed local volumes are supported"));
    }
    let mut filesystem = [0u16; 32];
    native_result(unsafe {
        GetVolumeInformationW(
            volume.as_ptr(),
            std::ptr::null_mut(),
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            filesystem.as_mut_ptr(),
            filesystem.len() as u32,
        )
    })?;
    let end = filesystem
        .iter()
        .position(|unit| *unit == 0)
        .unwrap_or(filesystem.len());
    if String::from_utf16_lossy(&filesystem[..end]) != "NTFS" {
        return Err(io::Error::other("Only NTFS has been validated"));
    }
    Ok(canonical)
}

fn final_path(file: &File) -> io::Result<PathBuf> {
    let mut buffer = vec![0; 32768];
    let length = unsafe {
        GetFinalPathNameByHandleW(
            file.as_raw_handle(),
            buffer.as_mut_ptr(),
            buffer.len() as u32,
            0,
        ) as usize
    };
    if length == 0 {
        return Err(io::Error::last_os_error());
    }
    if length >= buffer.len() {
        return Err(io::Error::other("The file path is too long"));
    }
    Ok(PathBuf::from(OsString::from_wide(&buffer[..length])))
}

pub fn write_document(target: &Path, mode: SaveMode, bytes: &[u8]) -> io::Result<DiskVersion> {
    let name = target
        .file_name()
        .ok_or_else(|| io::Error::other("Missing file name"))?;
    let parent = target
        .parent()
        .ok_or_else(|| io::Error::other("Missing parent"))?;
    let canonical_parent = validate_local_ntfs(parent)?;
    let create_new = matches!(mode, SaveMode::CreateNew);
    let target = if create_new {
        canonical_parent.join(name)
    } else {
        target.to_owned()
    };
    let mut file = OpenOptions::new()
        .write(true)
        .share_mode(FILE_SHARE_READ)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .create_new(create_new)
        .open(&target)?;
    if file.metadata()?.file_attributes()
        & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)
        != 0
        || final_path(&file)? != target
    {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "The authorized document path has changed",
        ));
    }
    file.write_all(bytes)?;
    file.set_len(bytes.len() as u64)?;
    file.sync_all()?;
    file_version(&file, bytes)
}

pub fn recycle_with(
    path: &Path,
    operation: impl FnOnce(&Path) -> io::Result<()>,
) -> io::Result<()> {
    validate_local_ntfs(path)?;
    operation(path)
}

pub fn recycle(path: &Path) -> io::Result<()> {
    recycle_with(path, |target| {
        trash::delete(target).map_err(io::Error::other)
    })
}
