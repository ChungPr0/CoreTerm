use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalDriveDto {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalFsEntryDto {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub size: u64,
    pub mtime_ms: Option<u64>,
    pub is_readonly: bool,
    pub is_hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalListDirResultDto {
    pub path: String,
    pub entries: Vec<LocalFsEntryDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalPathInfoDto {
    pub exists: bool,
    pub is_dir: bool,
    pub is_file: bool,
    pub resolved_path: String,
    pub parent_dir: String,
}
