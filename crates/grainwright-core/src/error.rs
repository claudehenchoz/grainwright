// SPDX-License-Identifier: GPL-3.0-or-later

use std::fmt;

/// Machine-readable reason for an [`Error`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorCode {
    /// A setting is out of range or inconsistent with another one.
    InvalidRecipe,
    /// A matrix is malformed, or its name is unknown.
    InvalidMatrix,
}

/// A rejected setting.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    /// Why it was rejected.
    pub code: ErrorCode,
    /// The recipe field at fault.
    pub field: &'static str,
    /// Explanation for the user.
    pub message: String,
}

impl Error {
    pub(crate) fn recipe(field: &'static str, message: impl Into<String>) -> Self {
        Self {
            code: ErrorCode::InvalidRecipe,
            field,
            message: message.into(),
        }
    }

    pub(crate) fn matrix(message: impl Into<String>) -> Self {
        Self {
            code: ErrorCode::InvalidMatrix,
            field: "method",
            message: message.into(),
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for Error {}
