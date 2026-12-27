// The shell guard-webview-login.sh runs: one browser window on a page with a
// login form, which it finds and fills, and one that shows a login form of the
// engine's own for an extension to fill.
//
// Logs to the console, which the engine writes to its log:
//
//   GUARD shell-loaded              the module ran
//   GUARD found username=… password=… url=…
//                                   what loginForm() answered for the page
//   GUARD filled=…                  what fillLogin() answered
//   GUARD moved found=… filled=…    whether another site's page has a form, and
//                                   what fillLogin() answered on it with the
//                                   login for the page before
//   GUARD unframed found=… filled=… whether the found form was the focused
//                                   frame's, and what fillLogin() answered
//                                   once the page removed that frame
//   GUARD shadow username=… filled=…
//                                   whether a form whose username is in a
//                                   shadow tree was found with it, and what
//                                   fillLogin() answered
//   GUARD bad-address name=…        what askForLogin() threw for http
//   GUARD replaced login=…          what an ask answered once a newer one
//                                   took its place
//   GUARD removed loginForm=… fillLogin=… askForLogin=… elementAt=…
//                                   how each call a removed page was still
//                                   answering ended
//   GUARD asked username=… password=…
//                                   the login the extension filled
//   GUARD unanswered                nothing filled the form in 10 seconds
//   GUARD never-loaded              the page never loaded
//   GUARD threw …                   a call failed

const ADDRESS = "https://mail.example/";

export const HostShell = () => {
  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const query = new URLSearchParams(location.search);
  const src = query.get("src");
  const elsewhere = query.get("elsewhere");
  const framed = query.get("framed");
  const shadow = query.get("shadow");
  if (
    src === null ||
    elsewhere === null ||
    framed === null ||
    shadow === null
  ) {
    throw new Error(
      "guard-webview-login: ?src=, &elsewhere=, &framed= and &shadow= are required",
    );
  } else {
    const viewOf = (url) => {
      const view = document.createElement("webview");
      view.style.display = "block";
      view.style.width = "100vw";
      view.style.height = "50vh";
      view.style.border = "0";
      document.body.append(view);
      view.setAttribute("src", url);
      return view;
    };
    const page = viewOf(src);
    const form = viewOf("about:blank");
    const gone = viewOf("about:blank");

    const wait = (milliseconds) =>
      new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
      });
    const loaded = async (url, tries) => {
      if (page.url === url && !page.loading && !form.loading && !gone.loading) {
        return true;
      } else if (tries === 0) {
        return false;
      } else {
        await wait(250);
        return loaded(url, tries - 1);
      }
    };
    const show = async (url) => {
      page.setAttribute("src", url);
      if (!(await loaded(url, 240))) {
        throw new Error(`${url} never loaded`);
      }
    };
    const ask = (request, view = form) =>
      view.askForLogin({
        style: "input { display: block; }",
        submit: "Fill in",
        title: "Mail",
        url: ADDRESS,
        ...request,
      });

    const run = async () => {
      if (!(await loaded(src, 240))) {
        say("never-loaded");
        return;
      }
      const found = await page.loginForm();
      say(
        found === null
          ? "found none"
          : `found username=${found.username} password=${found.password} url=${found.url}.`,
      );
      say(
        `filled=${await page.fillLogin({ password: "pä$$ <1>", username: "alex" })}`,
      );

      // Neither page may get it, though each has a form it fits.
      const late = { password: "late", username: "late" };
      await show(elsewhere);
      const moved = await page.fillLogin(late);
      say(`moved found=${(await page.loginForm()) !== null} filled=${moved}.`);

      await show(framed);
      const inFrame = await page.loginForm();
      await page.clickMatch("button");
      await page.nextMatchCount("iframe", 1);
      say(
        `unframed found=${inFrame?.password === true && !inFrame.username} filled=${await page.fillLogin({ password: "late" })}.`,
      );

      await show(shadow);
      const inShadow = await page.loginForm();
      say(
        `shadow username=${inShadow?.username} filled=${await page.fillLogin({ password: "shadowed", username: "shadowed" })}`,
      );

      try {
        await ask({ password: "Password", url: "http://example.com/" });
        say("bad-address name=none");
      } catch (error) {
        say(`bad-address name=${error.name}`);
      }

      // In the order the guard's verdict reads them.
      const unanswered = [
        ["loginForm", gone.loginForm()],
        ["fillLogin", gone.fillLogin({ username: "alex" })],
        ["askForLogin", ask({ password: "Password" }, gone)],
        ["elementAt", gone.elementAt(1, 1)],
      ];
      gone.remove();
      const ends = await Promise.all(
        unanswered.map(async ([call, answer]) => {
          const end = await Promise.race([
            answer.then(
              () => "answered",
              (error) => error.name,
            ),
            wait(5000).then(() => "nothing"),
          ]);
          return `${call}=${end}`;
        }),
      );
      say(`removed ${ends.join(" ")}.`);

      const replaced = ask({ password: "Password" });
      const asked = ask({ password: "Password", username: "Email" });
      say(`replaced login=${await replaced}`);
      const login = await Promise.race([asked, wait(10_000)]);
      say(
        login === undefined
          ? "unanswered"
          : `asked username=${login?.username} password=${login?.password}.`,
      );
    };
    run().catch((error) => {
      say(`threw ${error}`);
    });

    say("shell-loaded");
  }
};
