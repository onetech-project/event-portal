"use client";
import { Toolbar } from "@/components/super-admin/event/rich-text-toolbar";

import { EditorContent, useEditor } from "@tiptap/react";
import Link from "@tiptap/extension-link";
import StarterKit from "@tiptap/starter-kit";
import { useEffect } from "react";

/**
 * The admin WYSIWYG editor (spec 008 US4, research: TipTap MIT StarterKit only
 * — no Cloud/Pro extensions). Value in and out is an HTML string; the server
 * sanitizes on write, so this component stays a plain editing surface.
 *
 * The toolbar is built from ordinary buttons styled with the app's tokens —
 * no TipTap UI package.
 */
export function RichTextEditor({
  value,
  onChange,
  ariaLabel = "Rich text editor",
}: {
  value: string;
  onChange: (html: string) => void;
  ariaLabel?: string;
}) {
  const editor = useEditor({
    extensions: [
      StarterKit,
      Link.configure({
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
      }),
    ],
    content: value,
    // SSR-safe: render only after mount (TipTap v3 requirement in the App Router).
    immediatelyRender: false,
    editorProps: {
      attributes: {
        "aria-label": ariaLabel,
        class:
          "min-h-40 rounded-b-lg border border-t-0 px-3 py-2 text-sm focus:outline-none " +
          "[&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6 " +
          "[&_h2]:text-xl [&_h2]:font-semibold [&_h3]:text-lg [&_h3]:font-semibold " +
          "[&_a]:underline [&_p]:mb-2",
      },
    },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
  });

  // An outside value change (loading a saved document) replaces the content;
  // emitUpdate false so it does not echo back through onChange.
  useEffect(() => {
    if (editor !== null && value !== editor.getHTML()) {
      editor.commands.setContent(value, { emitUpdate: false });
    }
  }, [value, editor]);

  return (
    <div>
      <Toolbar editor={editor} />
      <EditorContent editor={editor} />
    </div>
  );
}
