//! Tests for how a line is written and which lines show.

use domicile_log::{line, shown, threshold_of};
use domicile_protocol::{LogLevel, LogLevels, Subsystem};

#[test]
fn on_the_journal_a_line_carries_its_priority() {
    assert_eq!(
        line(LogLevel::Error, "the engine died", true),
        "<3>domicile: the engine died"
    );
    assert_eq!(line(LogLevel::Warn, "x", true), "<4>domicile: x");
    assert_eq!(line(LogLevel::Info, "x", true), "<6>domicile: x");
    assert_eq!(line(LogLevel::Debug, "x", true), "<7>domicile: x");
    assert_eq!(line(LogLevel::Trace, "x", true), "<7>domicile: x");
}

#[test]
fn elsewhere_a_line_is_as_said() {
    assert_eq!(
        line(LogLevel::Error, "the engine died", false),
        "domicile: the engine died"
    );
}

#[test]
fn a_subsystem_shows_at_its_own_level_over_everything() {
    let agents = LogLevels {
        all: Some(LogLevel::Info),
        subsystems: [(Subsystem::Agents, LogLevel::Debug)].into(),
    };
    assert!(shown(
        LogLevel::Debug,
        threshold_of(Subsystem::Agents, &agents)
    ));
    assert!(!shown(
        LogLevel::Debug,
        threshold_of(Subsystem::Session, &agents)
    ));
    assert!(!shown(
        LogLevel::Warn,
        threshold_of(Subsystem::Agents, &LogLevels::default())
    ));
}
