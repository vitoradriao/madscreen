use std::{
    fs::{self, File},
    io::{BufReader, Read, Seek, SeekFrom},
    path::Path,
};

pub enum CorpusSource {
    Directory(Vec<Vec<u8>>),
    RawFile {
        reader: BufReader<File>,
        frame_bytes: usize,
        frame_count: u64,
        next_index: u64,
        buffer: Vec<u8>,
    },
}

impl CorpusSource {
    pub fn open(path: &Path, width: u32, height: u32) -> anyhow::Result<Self> {
        let frame_bytes = (width as usize)
            .checked_mul(height as usize)
            .and_then(|size| size.checked_mul(4))
            .filter(|&size| size > 0 && size <= 64 * 1024 * 1024)
            .ok_or_else(|| anyhow::anyhow!("quadro de corpus maior que 64 MiB ou vazio"))?;
        let metadata = fs::metadata(path)?;
        if metadata.is_dir() {
            let mut frames = Vec::with_capacity(8);
            for index in 0..8 {
                let frame_path = path.join(format!("{index:03}.bgra"));
                anyhow::ensure!(
                    fs::metadata(&frame_path)?.len() == frame_bytes as u64,
                    "corpus BGRA com tamanho incorreto"
                );
                let frame = fs::read(frame_path)?;
                anyhow::ensure!(
                    frame.len() == frame_bytes,
                    "corpus BGRA com tamanho incorreto"
                );
                frames.push(frame);
            }
            Ok(Self::Directory(frames))
        } else if metadata.is_file() {
            let file = File::open(path)?;
            let file_len = file.metadata()?.len();
            anyhow::ensure!(
                file_len > 0 && file_len % frame_bytes as u64 == 0,
                "corpus BGRA com tamanho incorreto"
            );
            Ok(Self::RawFile {
                reader: BufReader::new(file),
                frame_bytes,
                frame_count: file_len / frame_bytes as u64,
                next_index: 0,
                buffer: vec![0; frame_bytes],
            })
        } else {
            anyhow::bail!("corpus deve ser um diretorio ou arquivo regular")
        }
    }

    pub fn next_frame(&mut self, produced: u64) -> anyhow::Result<&[u8]> {
        match self {
            Self::Directory(frames) => Ok(&frames[produced as usize % frames.len()]),
            Self::RawFile {
                reader,
                frame_bytes,
                frame_count,
                next_index,
                buffer,
            } => {
                if *next_index >= *frame_count {
                    reader.seek(SeekFrom::Start(0))?;
                    *next_index = 0;
                }
                reader.read_exact(&mut buffer[..*frame_bytes])?;
                *next_index += 1;
                Ok(buffer)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TempDir(std::path::PathBuf);
    impl TempDir {
        fn new() -> std::io::Result<Self> {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "madscreen-corpus-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path)?;
            Ok(Self(path))
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn directory_cycles_eight_frames() -> anyhow::Result<()> {
        let dir = TempDir::new()?;
        for i in 0..8u8 {
            fs::write(dir.0.join(format!("{i:03}.bgra")), [i; 4])?;
        }
        let mut source = CorpusSource::open(&dir.0, 1, 1)?;
        for i in 0..9u64 {
            assert_eq!(source.next_frame(i)?, &[(i % 8) as u8; 4]);
        }
        Ok(())
    }
    #[test]
    fn raw_file_cycles_three_frames() -> anyhow::Result<()> {
        let dir = TempDir::new()?;
        let path = dir.0.join("frames.bgra");
        fs::write(&path, [0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2])?;
        let mut source = CorpusSource::open(&path, 1, 1)?;
        for i in 0..4u64 {
            assert_eq!(source.next_frame(i)?, &[(i % 3) as u8; 4]);
        }
        Ok(())
    }
    #[test]
    fn raw_file_rejects_empty_and_partial_frames() -> anyhow::Result<()> {
        let dir = TempDir::new()?;
        let path = dir.0.join("frames.bgra");
        for data in [&[][..], &[0u8; 5][..]] {
            fs::write(&path, data)?;
            assert!(CorpusSource::open(&path, 1, 1).is_err());
        }
        Ok(())
    }
}
