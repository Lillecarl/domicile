// The shell guard-mobile-user-agent.sh drives. Reports what the engine tells
// sites about the device, in `navigator.userAgentData` (and so the
// `Sec-CH-UA-Mobile` and `Sec-CH-UA-Platform` headers) and the User-Agent:
//
//   GUARD ua mobile=<true|false> platform=<platform> agent=<Mobile|desktop>
//
// `platform` is the control: it is `Linux` with the switch or without it.

export const HostShell = () => {
  const agent = / Mobile /.test(navigator.userAgent) ? "Mobile" : "desktop";
  console.log(
    `GUARD ua mobile=${navigator.userAgentData.mobile} platform=${navigator.userAgentData.platform} agent=${agent}`,
  );
};
