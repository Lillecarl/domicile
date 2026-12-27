//! Behavior tests for `domicile_host::lock_policy`, against a stand-in for
//! polkit on a peer-to-peer connection, so no bus daemon is needed.

use std::collections::HashMap;
use std::os::unix::net::UnixStream;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use domicile_host::lock_policy::{may_be_asked_about, Asker, LockPolicy, Refused};
use domicile_protocol::{Bus, SystemRequest};
use zbus::connection::Builder;
use zbus::{Connection, OwnedVariant};

/// How long a test lets a question take. Over it only when the test says so.
const PATIENCE: Duration = Duration::from_secs(10);

/// What polkit was asked.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Question {
    subject: (String, String),
    action: String,
    details: HashMap<String, String>,
    flags: u32,
}

/// polkit's answer: authorized, and whether a password could change it.
type Answer = Result<(bool, bool), String>;

/// polkit's `AuthorizationResult`: one structure, not three values.
type Authorization = (bool, bool, HashMap<String, String>);

/// Tells `asked` each question, and answers with the next of `answers`.
struct Authority {
    asked: Mutex<Sender<Question>>,
    answers: Mutex<Receiver<Answer>>,
}

#[zbus::interface(name = "org.freedesktop.PolicyKit1.Authority")]
impl Authority {
    fn check_authorization(
        &self,
        subject: (String, HashMap<String, OwnedVariant>),
        action: String,
        details: HashMap<String, String>,
        flags: u32,
        _cancellation: String,
    ) -> zbus::fdo::Result<(Authorization,)> {
        let (kind, mut about) = subject;
        let name = about.remove("name").expect("a bus name");
        self.asked
            .lock()
            .unwrap()
            .send(Question {
                subject: (kind, String::try_from(name).expect("a string")),
                action,
                details,
                flags,
            })
            .expect("the test listens");
        match self.answers.lock().unwrap().recv().expect("an answer") {
            Ok((authorized, challenge)) => Ok(((authorized, challenge, HashMap::new()),)),
            Err(why) => Err(zbus::fdo::Error::Failed(why)),
        }
    }
}

/// A policy, the questions its polkit hears, and the answers it gives.
struct Desk {
    policy: Arc<LockPolicy>,
    asked: Receiver<Question>,
    answer: Sender<Answer>,
    _serving: Arc<Mutex<Vec<Connection>>>,
}

fn desk(limit: Duration) -> Desk {
    let (tell, asked) = channel();
    let (answer, answers) = channel();
    let authority = Mutex::new(Some(Authority {
        asked: Mutex::new(tell),
        answers: Mutex::new(answers),
    }));
    let serving: Arc<Mutex<Vec<Connection>>> = Arc::default();
    let policy = LockPolicy::asking_with(limit, {
        let serving = serving.clone();
        move || {
            let authority = authority.lock().unwrap().take().expect("one connection");
            let (ours, theirs) = UnixStream::pair()?;
            let service = std::thread::spawn(move || {
                zbus::block_on(
                    Builder::unix_stream(theirs)
                        .server(zbus::Guid::generate())
                        .p2p()
                        .serve_at("/org/freedesktop/PolicyKit1/Authority", authority)
                        .build(),
                )
            });
            let connection = zbus::block_on(Builder::unix_stream(ours).p2p().build())?;
            serving
                .lock()
                .unwrap()
                .push(service.join().expect("the service starts")?);
            Ok(Asker {
                connection,
                name: ":1.7".into(),
            })
        }
    });
    Desk {
        policy: Arc::new(policy),
        asked,
        answer,
        _serving: serving,
    }
}

fn call(destination: &str, interface: &str, member: &str) -> SystemRequest {
    SystemRequest::DbusCall {
        bus: Bus::System,
        destination: destination.into(),
        path: "/net/example/Light".into(),
        interface: interface.into(),
        member: member.into(),
        signature: "b".into(),
        body: "[true]".into(),
    }
}

fn light() -> SystemRequest {
    call("net.example.Light", "net.example.Light1", "Set")
}

fn matching(sender: Option<&str>, interface: Option<&str>) -> SystemRequest {
    SystemRequest::DbusMatch {
        bus: Bus::System,
        sender: sender.map(Into::into),
        path: None,
        interface: interface.map(Into::into),
        member: None,
    }
}

mod answers {
    use super::*;

    #[test]
    fn a_yes_allows_the_call_and_polkit_hears_all_of_it() {
        let desk = desk(PATIENCE);
        desk.answer.send(Ok((true, false))).unwrap();

        assert_eq!(desk.policy.allows(&light()), Ok(()));

        let details = [
            ("bus", "system"),
            ("destination", "net.example.Light"),
            ("path", "/net/example/Light"),
            ("interface", "net.example.Light1"),
            ("member", "Set"),
            ("signature", "b"),
            ("body", "[true]"),
        ];
        assert_eq!(
            desk.asked.recv_timeout(PATIENCE).unwrap(),
            Question {
                subject: ("system-bus-name".into(), ":1.7".into()),
                action: "org.domicile.lock.dbus-call".into(),
                details: details
                    .map(|(name, value)| (name.to_string(), value.to_string()))
                    .into(),
                // No password prompt: the lock screen is up.
                flags: 0,
            }
        );
    }

    /// Its own action, so a rule that allows a call allows no match. What the
    /// match leaves open is left out, for a rule to see as `undefined`.
    #[test]
    fn a_match_is_a_question_of_its_own() {
        let desk = desk(PATIENCE);
        desk.answer.send(Ok((true, false))).unwrap();

        assert_eq!(
            desk.policy.allows(&matching(
                Some("net.example.Light"),
                Some("net.example.Light1")
            )),
            Ok(())
        );

        let asked = desk.asked.recv_timeout(PATIENCE).unwrap();
        assert_eq!(asked.action, "org.domicile.lock.dbus-match");
        assert_eq!(
            asked.details,
            [
                ("bus", "system"),
                ("sender", "net.example.Light"),
                ("interface", "net.example.Light1"),
            ]
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .into()
        );
    }

    #[test]
    fn a_no_refuses_it() {
        let desk = desk(PATIENCE);
        desk.answer.send(Ok((false, false))).unwrap();

        assert_eq!(desk.policy.allows(&light()), Err(Refused::ByPolicy));
    }

    #[test]
    fn a_yes_that_needs_a_password_refuses_it() {
        let desk = desk(PATIENCE);
        desk.answer.send(Ok((false, true))).unwrap();

        assert_eq!(desk.policy.allows(&light()), Err(Refused::ByPolicy));
    }

    /// What a machine without the action's `.policy` file answers.
    #[test]
    fn an_error_refuses_it() {
        let desk = desk(PATIENCE);
        desk.answer.send(Err("not registered".into())).unwrap();

        assert!(matches!(
            desk.policy.allows(&light()),
            Err(Refused::CouldNotAsk(_))
        ));
    }

    #[test]
    fn a_machine_without_a_bus_refuses_it() {
        let policy = LockPolicy::asking_with(PATIENCE, || {
            Err(zbus::Error::Failure("no system bus".into()))
        });

        assert!(matches!(
            policy.allows(&light()),
            Err(Refused::CouldNotAsk(_))
        ));
    }
}

mod slow_rules {
    use super::*;

    #[test]
    fn a_rule_over_the_limit_refuses_the_call_and_holds_the_next_until_it_ends() {
        let desk = desk(Duration::from_millis(50));

        assert_eq!(desk.policy.allows(&named("First")), Err(Refused::TooSlow));
        // polkitd still runs the first rule, so it is not sent this one.
        assert_eq!(desk.policy.allows(&named("Held")), Err(Refused::TooSlow));

        // The late yes allows nothing; the next question gets its own answer.
        desk.answer.send(Ok((true, false))).unwrap();
        let until = Instant::now() + PATIENCE;
        let next = loop {
            desk.answer.send(Ok((false, false))).unwrap();
            match desk.policy.allows(&named("Next")) {
                Err(Refused::TooSlow) if Instant::now() < until => {}
                answered => break answered,
            }
        };
        assert_eq!(next, Err(Refused::ByPolicy));
        let heard: Vec<String> = desk
            .asked
            .try_iter()
            .map(|question| question.details["member"].clone())
            .collect();
        assert_eq!(heard.first().map(String::as_str), Some("First"));
        assert!(!heard.contains(&"Held".to_string()), "{heard:?}");
    }

    /// A shell asks the same of a service several times at once. polkit decides
    /// after each of them asked, so one answer is every one's.
    #[test]
    fn the_same_question_asked_again_while_it_waits_is_put_once() {
        const AGAIN: usize = 8;
        let desk = desk(PATIENCE);
        let first = asking(&desk, "First");
        assert_eq!(asked(&desk), "First");

        let again: Vec<_> = (0..AGAIN).map(|_| asking(&desk, "Same")).collect();
        // Until most of them wait: one that comes late asks for itself.
        std::thread::sleep(Duration::from_millis(200));
        for _ in 0..=AGAIN {
            desk.answer.send(Ok((true, false))).unwrap();
        }

        assert_eq!(first.join().unwrap(), Ok(()));
        for one in again {
            assert_eq!(one.join().unwrap(), Ok(()));
        }
        let put = desk.asked.try_iter().count();
        assert!((1..AGAIN).contains(&put), "put {put} times");
    }

    /// What it reads may have changed since polkit began to decide.
    #[test]
    fn the_same_question_asked_while_polkit_decides_is_put_again() {
        let desk = desk(PATIENCE);
        let first = asking(&desk, "Same");
        assert_eq!(asked(&desk), "Same");
        let second = asking(&desk, "Same");

        desk.answer.send(Ok((true, false))).unwrap();
        assert_eq!(first.join().unwrap(), Ok(()));
        assert_eq!(asked(&desk), "Same");
        desk.answer.send(Ok((false, false))).unwrap();
        assert_eq!(second.join().unwrap(), Err(Refused::ByPolicy));
    }

    fn asking(desk: &Desk, member: &str) -> JoinHandle<Result<(), Refused>> {
        let (policy, request) = (desk.policy.clone(), named(member));
        std::thread::spawn(move || policy.allows(&request))
    }

    fn asked(desk: &Desk) -> String {
        desk.asked
            .recv_timeout(PATIENCE)
            .expect("polkit is asked")
            .details["member"]
            .clone()
    }

    fn named(member: &str) -> SystemRequest {
        call("net.example.Light", "net.example.Light1", member)
    }
}

/// What the compositor refuses whatever polkit says.
mod never_asked {
    use super::*;

    fn refused(request: &SystemRequest) {
        assert!(!may_be_asked_about(request), "{request:?}");
        // No answer is ready, so asking would run into the limit.
        assert_eq!(
            desk(Duration::from_millis(50)).policy.allows(request),
            Err(Refused::Never)
        );
    }

    #[test]
    fn a_call_to_another_service_may_be_asked_about() {
        assert!(may_be_asked_about(&light()));
    }

    #[test]
    fn the_services_that_end_the_lock_or_hold_secrets() {
        for name in [
            "org.freedesktop.login1",
            "org.freedesktop.systemd1",
            "org.freedesktop.secrets",
            "org.freedesktop.PolicyKit1",
            "org.freedesktop.DBus",
            "org.freedesktop.Flatpak",
            "org.freedesktop.portal.Desktop",
            "org.freedesktop.impl.portal.desktop.domicile",
            "org.gnome.keyring",
        ] {
            refused(&call(name, "net.example.Light1", "Set"));
        }
    }

    /// A service can own several names: gnome-keyring serves the Secret
    /// Service as `org.gnome.keyring` too.
    #[test]
    fn their_interfaces_on_any_service() {
        for interface in [
            "org.freedesktop.login1.Session",
            "org.freedesktop.systemd1.Manager",
            "org.freedesktop.Secret.Service",
            "org.freedesktop.PolicyKit1.Authority",
            "org.freedesktop.DBus",
            "org.freedesktop.portal.OpenURI",
            "org.freedesktop.Flatpak",
            "org.kde.KWallet",
        ] {
            refused(&call("net.example.Light", interface, "Set"));
        }
    }

    /// Every service answers these, about its own interfaces.
    #[test]
    fn a_service_s_properties_and_objects_may_be_asked_about() {
        let light = "net.example.Light";
        for request in [
            properties(light, "Get", r#"["net.example.Light1", "On"]"#),
            properties(light, "GetAll", r#"["net.example.Light1"]"#),
            call(
                light,
                "org.freedesktop.DBus.ObjectManager",
                "GetManagedObjects",
            ),
        ] {
            assert!(may_be_asked_about(&request), "{request:?}");
        }
    }

    /// The interface a property belongs to is the first argument.
    #[test]
    fn the_properties_of_their_interfaces_on_any_service() {
        for body in [
            r#"["org.freedesktop.Secret.Collection"]"#,
            r#"["org.freedesktop.login1.Session"]"#,
            // Every interface's, on some services.
            r#"[""]"#,
            "[1]",
            "[]",
            "not JSON",
        ] {
            refused(&properties("net.example.Light", "GetAll", body));
        }
        refused(&properties(
            "org.freedesktop.login1",
            "GetAll",
            r#"["net.example.Light1"]"#,
        ));
    }

    fn properties(destination: &str, member: &str, arguments: &str) -> SystemRequest {
        SystemRequest::DbusCall {
            bus: Bus::System,
            destination: destination.into(),
            path: "/net/example/Light".into(),
            interface: "org.freedesktop.DBus.Properties".into(),
            member: member.into(),
            signature: "s".into(),
            body: arguments.into(),
        }
    }

    /// A unique name hides from the rule which service it is.
    #[test]
    fn a_unique_name() {
        refused(&call(":1.42", "net.example.Light1", "Set"));
    }

    /// A match that names no sender hears every service, these included.
    #[test]
    fn a_match_that_could_hear_them() {
        for (sender, interface) in [
            (None, None),
            (None, Some("net.example.Light1")),
            (Some(":1.42"), None),
            (Some("org.freedesktop.login1"), None),
            (Some("org.freedesktop.DBus"), None),
            (Some("org.gnome.keyring"), None),
            (
                Some("net.example.Light"),
                Some("org.freedesktop.Secret.Service"),
            ),
        ] {
            refused(&matching(sender, interface));
        }
    }

    /// The bus takes a match as text: `sender='…',interface='…'`. A quote or a
    /// comma would let one field set another, which polkit never sees.
    #[test]
    fn a_field_that_holds_another() {
        for hidden in [
            "net.example.Light1',sender='org.freedesktop.login1",
            "net.example.Light1,sender=org.freedesktop.login1",
        ] {
            refused(&matching(Some("net.example.Light"), Some(hidden)));
            refused(&matching(Some(hidden), None));
            refused(&call("net.example.Light", hidden, "Set"));
        }
    }

    #[test]
    fn a_match_of_another_service_may_be_asked_about() {
        for interface in [
            None,
            Some("net.example.Light1"),
            Some("org.freedesktop.DBus.Properties"),
            Some("org.freedesktop.DBus.ObjectManager"),
        ] {
            let request = matching(Some("net.example.Light"), interface);
            assert!(may_be_asked_about(&request), "{request:?}");
        }
    }

    #[test]
    fn a_process() {
        refused(&SystemRequest::Spawn {
            argv: vec!["true".into()],
            cwd: None,
            env: Default::default(),
            stdin: false,
            terminal: None,
        });
    }
}
