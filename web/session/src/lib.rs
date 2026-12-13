// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 GNX contributors

use std::cell::Cell;

#[derive(Clone, Copy)]
#[repr(u32)]
enum Phase {
    Idle,
    Starting,
    Running,
    Stopping,
    Failed,
}

thread_local! {
    static SESSION: Cell<Phase> = const { Cell::new(Phase::Idle) };
}

/// Browser ABI: start, booted, stop requested, stopped, failed, exited,
/// stop failed.
/// Returns the current phase, or -1 when the event is out of order.
#[unsafe(no_mangle)]
pub extern "C" fn session_event(event: u32) -> i32 {
    SESSION.with(|session| {
        let next = match (session.get(), event) {
            (Phase::Idle | Phase::Failed, 0) => Phase::Starting,
            (Phase::Starting, 1) => Phase::Running,
            (Phase::Running, 2) => Phase::Stopping,
            (Phase::Stopping, 6) => Phase::Running,
            (Phase::Stopping, 3) | (Phase::Running, 5) => Phase::Idle,
            (Phase::Starting | Phase::Stopping | Phase::Running, 4) => Phase::Failed,
            _ => return -1,
        };
        session.set(next);
        next as i32
    })
}
