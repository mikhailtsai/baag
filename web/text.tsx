import { Fragment, type ReactNode, useMemo } from 'react'
import { marked, type Token, type Tokens } from 'marked'

// Render a limited Markdown vocabulary with React. Never inject HTML or load
// external images from a project, an uploaded file, or a model response.
export function RichText({ text, pick }: { text: string; pick?: (id: string) => void }) {
  const tree = useMemo(() => marked.lexer(text), [text])
  function draw(t: Token): ReactNode {
    switch (t.type) {
      case 'space':
        return null
      case 'escape':
        return t.text
      case 'strong':
        return <strong>{render(t.tokens)}</strong>
      case 'em':
        return <em>{render(t.tokens)}</em>
      case 'del':
        return <del>{render(t.tokens)}</del>
      case 'br':
        return <br />
      case 'code':
        return <pre>{t.text}</pre>
      case 'codespan':
        return <code>{t.text}</code>
      case 'heading':
        return <h3>{render(t.tokens)}</h3>
      case 'blockquote':
        return <blockquote>{render(t.tokens)}</blockquote>
      case 'paragraph':
        return <p>{render(t.tokens)}</p>
      case 'text':
        return t.tokens ? render(t.tokens) : t.text
      case 'link': {
        const text = render(t.tokens)
        if (pick && t.href.startsWith('#item='))
          return (
            <button type="button" className="inlineLink" onClick={() => pick(t.href.slice(6))}>
              {text}
            </button>
          )
        return t.href.startsWith('https://') ? (
          <a href={t.href} target="_blank" rel="noopener noreferrer">
            {text}
          </a>
        ) : (
          text
        )
      }
      case 'image':
        return t.text
      case 'hr':
        return <hr />
      case 'list': {
        const list = t as Tokens.List
        const parts = list.items.map((item, i) => <li key={i}>{render(item.tokens)}</li>)
        return list.ordered ? <ol start={Number(list.start) || 1}>{parts}</ol> : <ul>{parts}</ul>
      }
      case 'table': {
        const table = t as Tokens.Table
        return (
          <div className="scrollTable">
            <table>
              <thead>
                <tr>
                  {table.header.map((c, i) => (
                    <th key={i}>{render(c.tokens)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((c, j) => (
                      <td key={j}>{render(c.tokens)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }
      default:
        return t.raw
    }
  }
  function render(tokens: Token[] = []): ReactNode {
    return tokens.map((t, i) => <Fragment key={i}>{draw(t)}</Fragment>)
  }
  return <div className="rich">{render(tree)}</div>
}
