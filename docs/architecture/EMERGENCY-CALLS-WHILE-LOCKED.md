# Emergency calls from a locked screen

Status: a proposal, reviewed by the phone's side. Nothing is built, and nothing
is to be built before the first condition holds.

A locked desktop refuses every outgoing call, 112 included. A phone must let
anyone who holds it call for help.

## First condition: the phone can place the call

A button that fails is worse than none, because somebody trusts it. Today
nobody knows whether this one would work, on the Fairphone 4 or its network.

**Through the modem**, where the Phone app sends 112 and 911 now:

- The phone has no record of any outgoing call this way. ModemManager does
  offer it.
- ModemManager 1.24.2 passes 112 on as an ordinary number. libqmi's
  `Dial Call` has only a number, so all depends on the modem's firmware.
- The network gives this phone no circuit-switched calls. In an emergency 3GPP
  lets a modem use another network or radio, and this modem has 2G and 3G
  allowed. Whether the firmware does it is unknown.
- **In Sweden that road ends in 2027.** All 3G networks are closed, and of 2G
  only Telia's is left, until the end of 2027
  ([PTS](https://pts.se/internet-och-telefoni/teknikskifte/)). PTS accepts
  roaming to it only as a backup, and tells people not to test 112.
- Whether the modem's own IMS is on is unknown. Its queries answered
  `InvalidOperation`, which may only mean that they want a bind first.
- **The call may be silent both ways.** A modem's call has its sound in the
  modem's voice DSP. The phone has never routed that, while imsd's calls have
  theirs in PipeWire. "Connected" would then mislead.
- Fixed dialing is on in the SIM. 112 is normally exempt.

**Through imsd**, the only path that carries calls today:

- It sends 112 to `urn:service:sos` over its ordinary registration, then as a
  plain call. It has no emergency registration or emergency data connection.
- A network commonly answers that with 380, "Alternative Service", and expects
  an emergency registration. Nobody has seen what this one does.

**No test dials 112 or any other emergency number on a radio.** What helps
without it:

1. **The lasting way: emergency calls over 4G in imsd.** An emergency data
   connection and registration, then the call to `urn:service:sos`. Nobody has
   planned it. Its messages can be tested against a network in a lab.
2. For the modem's path, while a 2G network lives: sound for a modem's call, set
   up and heard in both directions on an ordinary call. The owner allows that
   call first. In Sweden it has little worth, as above.

An ordinary call proves the sound and the path through ModemManager. It proves
nothing of 112 in either direction: a network may refuse the one and take the
other. Only a test arranged with the network or the emergency service proves
the rest, and that is the owner's to arrange.

## One request that Domicile carries out

The lock screen sends "call for help" with 112 or 911. Domicile finds the
modem, creates the call and starts it. It reports the call's state, and ends
the call when asked.

- **Compiled, not a rule.** polkit runs one rule at a time. A rule that hangs
  would refuse the call for up to 15 seconds, and a broken rule file for good.
- **The page names no object.** `Call.Start` has no number in it, so an entry in
  `READOUTS` for it would start any call that some program left unstarted.
- **The modem is found while locked.** Its path changes when ModemManager
  restarts. A page would need `GetManagedObjects` for it, which also shows the
  owner's number.
- **It ends only the call it started.**
- **Two numbers.** Every network takes 112 and 911 (3GPP TS 22.101, 10.1.1).

The cost is a new request in the protocol, and ModemManager in the compositor.
Four entries in `READOUTS` would be less code, but have the two faults above.

No fallback to imsd in the first version. Its path is as unproven, and a silent
call that "connected" would never fall back.

## On the screen

- "Emergency" is on the PIN pad's page and opens a page of its own.
- Hidden until the owner turns it on, after proof.
- Calling takes a press and hold, so a pocket does not call.
- The page says what happens: calling, connected, failed and why. Hang up is
  always there.

## Tests

In a VM with no modem, against a fake ModemManager:

- 112 and 911 are called while locked, with polkitd stopped, with a rule that
  never ends, and after ModemManager restarts under the lock.
- `1120`, `+46701234567` and no number are refused.
- Hang up ends that call and no other.
- A tap does not call; a hold does.
