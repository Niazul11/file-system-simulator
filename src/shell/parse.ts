// Turns a line such as  ls *.txt | grep "my notes" > found.txt  into steps the shell can run.

export interface Piece {
  text: string;
  quote: '' | "'" | '"';
}
export type Word = Piece[];

export interface Command {
  words: Word[];
  input?: Word; // < file
  output?: { word: Word; append: boolean }; // > file or >> file
  hideErrors?: boolean; // 2>/dev/null
}

export interface Step {
  when: 'always' | 'success' | 'failure'; // after ; or && or ||
  pipeline: Command[];
}

export class SyntaxProblem extends Error {}

type Token = { op: string } | { word: Word };

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let word: Word | null = null;
  const add = (text: string, quote: Piece['quote']) => {
    word ??= [];
    const last = word.at(-1);
    if (last && last.quote === quote) last.text += text;
    else word.push({ text, quote });
  };
  const end = () => {
    if (word) tokens.push({ word });
    word = null;
  };

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '\\') {
      add(line[++i] ?? '', "'");
    } else if (char === "'" || char === '"') {
      let text = '';
      for (i++; line[i] !== char; i++) {
        if (i >= line.length) throw new SyntaxProblem(`unexpected end of line while looking for ${char}`);
        if (char === '"' && line[i] === '\\' && '"\\$'.includes(line[i + 1] ?? ' ')) {
          add(text, char);
          add(line[++i], "'");
          text = '';
        } else text += line[i];
      }
      add(text, char);
    } else if (/\s/.test(char)) {
      end();
    } else if (char === '#' && !word) {
      break;
    } else if (!word && line.startsWith('2>/dev/null', i)) {
      tokens.push({ op: '2>' });
      i += '2>/dev/null'.length - 1;
    } else if ('|&;<>'.includes(char)) {
      end();
      const double = char !== ';' && char !== '<' && line[i + 1] === char;
      tokens.push({ op: double ? char + char : char });
      if (double) i++;
    } else {
      add(char, '');
    }
  }
  end();
  return tokens;
}

export function parse(line: string): Step[] {
  const steps: Step[] = [];
  let command: Command = { words: [] };
  let pipeline: Command[] = [];
  let when: Step['when'] = 'always';

  const endCommand = (op: string) => {
    if (command.words.length === 0) throw new SyntaxProblem(`syntax error near unexpected token \`${op}'`);
    pipeline.push(command);
    command = { words: [] };
  };
  const endStep = (op: string, next: Step['when']) => {
    endCommand(op);
    steps.push({ when, pipeline });
    pipeline = [];
    when = next;
  };

  const tokens = tokenize(line);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if ('word' in token) command.words.push(token.word);
    else if (token.op === '2>') command.hideErrors = true;
    else if (token.op === '|') endCommand('|');
    else if (token.op === ';') endStep(';', 'always');
    else if (token.op === '&&') endStep('&&', 'success');
    else if (token.op === '||') endStep('||', 'failure');
    else if (token.op === '&') throw new SyntaxProblem('jobs in the background are not supported here');
    else {
      const target = tokens[++i];
      if (!target || !('word' in target)) throw new SyntaxProblem("syntax error near unexpected token `newline'");
      if (token.op === '<') command.input = target.word;
      else command.output = { word: target.word, append: token.op === '>>' };
    }
  }
  if (command.words.length > 0) endStep('newline', 'always');
  else if (pipeline.length > 0 || when !== 'always') throw new SyntaxProblem('syntax error: unexpected end of line');
  return steps;
}

// Puts a file name into a command. Plain names stay as they are, others get quotes.
export function quote(name: string): string {
  if (/^[\p{L}\p{M}\p{N}_./+:@%,][\p{L}\p{M}\p{N}_./+:@%,-]*$/u.test(name)) return name;
  const safe = name.startsWith('-') ? `./${name}` : name;
  return `'${safe.replaceAll("'", "'\\''")}'`;
}

// The test behind * ? and [abc]. Everything else in the pattern means itself.
export function globToRegExp(pattern: string, flags = 'u'): RegExp {
  const source = pattern.replace(/\[[^\]]+\]|[\s\S]/gu, (part) => {
    if (part === '*') return '[\\s\\S]*';
    if (part === '?') return '[\\s\\S]';
    if (part.length > 2 && part[0] === '[') return `[${part.slice(1, -1).replace(/^!/, '^').replace(/[\\[\]]/g, '\\$&')}]`;
    return part.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  });
  return new RegExp(`^${source}$`, flags);
}
