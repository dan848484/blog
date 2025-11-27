import { BlogPosts } from "app/components/posts";

export default function Page() {
  return (
    <section>
      <h1 className="mb-8 text-2xl font-semibold tracking-tighter">Hi</h1>
      <p className="mb-4">{`I'm Dan, a software engineer in Tokyo.`}</p>
      <div className="my-8">
        <BlogPosts />
      </div>
    </section>
  );
}
