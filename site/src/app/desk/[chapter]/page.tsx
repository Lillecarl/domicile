import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TourKeys } from "../../../desk/TourKeys";
import { CHAPTERS } from "../../../home/chapter-list";
import { COMPARISON } from "../../../home/OneChromium";
import { Accent } from "../../../page/Accent";

type Params = { chapter: string };

export const dynamicParams = false;

export const generateStaticParams = (): Params[] =>
  [...CHAPTERS, ...COMPARISON].map(({ slug }) => ({ chapter: slug }));

/** Not for search: the homepage has the same words. */
export const generateMetadata = async ({
  params,
}: {
  params: Promise<Params>;
}): Promise<Metadata> => {
  const { chapter } = await params;
  return {
    alternates: {
      canonical: isChapter(chapter) ? `/#${chapter}` : "/#compositor",
    },
    robots: { follow: true, index: false },
    title: pageNamed(chapter).title,
  };
};

/** One chapter or side of the comparison: a page in a window of the desk. */
const ChapterPage = async ({ params }: { params: Promise<Params> }) => {
  const { chapter } = await params;
  return (
    <Accent product="domicile">
      {/* A site that refuses a frame, as GitHub does, opens beside the desk. */}
      <base target="_blank" />
      <main>{pageNamed(chapter).render("window")}</main>
      <TourKeys />
    </Accent>
  );
};

const isChapter = (slug: string) =>
  CHAPTERS.some((chapter) => chapter.slug === slug);

const pageNamed = (slug: string) =>
  [...CHAPTERS, ...COMPARISON].find((page) => page.slug === slug) ?? notFound();

export default ChapterPage;
