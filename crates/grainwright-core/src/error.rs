// SPDX-License-Identifier: GPL-3.0-or-later

use std::fmt;

use serde::Serialize;

/// Machine-readable reason for an [`Error`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// A setting is out of range or inconsistent with another one.
    InvalidRecipe,
    /// A matrix is malformed, or its name is unknown.
    InvalidMatrix,
    /// Text is not a color.
    InvalidColor,
    /// The file type is unknown or not supported.
    UnsupportedFormat,
    /// The file is damaged.
    DecodeFailed,
    /// An image is larger than the limits.
    ImageTooLarge,
    /// Transparency needs a palette entry, but all 256 are used.
    GifPaletteFull,
    /// The frames of an animation have different sizes.
    FrameSizeMismatch,
}

/// A rejected setting or image.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Error {
    /// Why it was rejected.
    pub code: ErrorCode,
    /// The recipe field at fault, if there is one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<&'static str>,
    /// Explanation for the user.
    pub message: String,
}

impl Error {
    /// An error with a message for the user.
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            field: None,
            message: message.into(),
        }
    }

    pub(crate) fn recipe(field: &'static str, message: impl Into<String>) -> Self {
        Self {
            field: Some(field),
            ..Self::new(ErrorCode::InvalidRecipe, message)
        }
    }

    pub(crate) fn matrix(message: impl Into<String>) -> Self {
        Self {
            field: Some("method"),
            ..Self::new(ErrorCode::InvalidMatrix, message)
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Error {}
