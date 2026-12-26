"""Limite les outils d'un serveur MCP dans un config.yaml Hermes. Usage : mcp-include.py fichier serveur outil..."""
import re
import sys


def limit(text, server, tools):
    lines = text.split('\n')
    start = next(i for i, l in enumerate(lines) if re.match(r'mcp_servers:\s*$', l))
    head = None
    for i in range(start + 1, len(lines)):
        if lines[i] and not lines[i].startswith((' ', '#')):
            break
        if re.match(rf'  {re.escape(server)}:\s*$', lines[i]):
            head = i
            break
    if head is None:
        raise SystemExit(f'Serveur {server} absent de la configuration')
    end = head + 1
    while end < len(lines) and lines[end].startswith('    '):
        end += 1
    body, skipping = [], False
    for line in lines[head + 1:end]:
        if re.match(r'    tools:', line):
            skipping = True
            continue
        if skipping and line.startswith(('     ', '    - ')):
            continue
        skipping = False
        body.append(line)
    block = ['    tools:', '      include:'] + [f'      - {t}' for t in tools]
    return '\n'.join(lines[:head + 1] + body + block + lines[end:])


if __name__ == '__main__':
    path, server, *tools = sys.argv[1:]
    with open(path, encoding='utf-8') as f:
        new = limit(f.read(), server, tools)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(new)
    print(f'{server} limité à {len(tools)} outils : {", ".join(tools)}')
