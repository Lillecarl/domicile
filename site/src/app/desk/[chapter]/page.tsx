import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TourKeys } from "../../../desk/TourKeys";
import { CHAPTERS } from "../../../home/chapter-list";
import { Accent } from "../../../page/Accent";

type Params = { chapter: string };

export const dynamicParams = false;

export const generateStaticParams = (): Params[] =>
  CHAPTERS.map(({ slug }) => ({ chapter: slug }));

/** Not for search: the homepage has the same words. */
export const generateMetadata = async ({
  params,
}: {
  params: Promise<Params>;
}): Promise<Metadata> => {
  const { chapter } = await params;
  return {
    alternates: { canonical: `/#${chapter}` },
    robots: { follow: true, index: false },
    title: chapterNamed(chapter).title,
  };
};

/** One chapter, alone: the page in a window of the homepage's desk. */
const ChapterPage = async ({ params }: { params: Promise<Params> }) => {
  const { chapter } = await params;
  return (
    <Accent product="domicile">
      {/* A site that refuses a frame, as GitHub does, opens beside the desk. */}
      <base target="_blank" />
      <main>{chapterNamed(chapter).render("window")}</main>
      <TourKeys />
    </Accent>
  );
};

const chapterNamed = (slug: string) =>
  CHAPTERS.find((chapter) => chapter.slug === slug) ?? notFound();

export default ChapterPage;
