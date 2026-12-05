# Violet Call

Chamadas de voz/vídeo com perfil, amigos por ID, grupos e compartilhamento de tela.

## Rodar no Windows
1. Instale o Node.js (LTS).
2. Abra esta pasta no VS Code.
3. `npm install`
4. `npm start`
5. Abra http://localhost:3000

> Estrutura: `server.js` fica na raiz e a interface em `public/index.html`.
> Apague o `index.html` antigo da raiz.

## Como usar
- Cada pessoa recebe um **ID único** (ex.: `K7Q2XM`) e pode editar nome, bio e avatar em ✎.
- Digite o ID de um amigo e toque em **Adicionar**. Ele aceita na aba **Pedidos**.
- Toque em 📞 para ligar. Em **Grupos**, crie um grupo com amigos (até 6 pessoas por chamada).
- Na chamada: microfone, câmera, **compartilhar tela** e sair. Toque num vídeo para ampliar.

## Dados
Contas, amigos e grupos ficam em `data.json` (criado automaticamente, não envie ao Git).
Cada navegador guarda um token local que identifica a conta; limpar os dados do navegador cria uma conta nova.

## Para publicar na internet
- Use HTTPS (obrigatório para câmera, microfone e tela).
- Adicione um servidor TURN: o STUN público não atravessa todas as redes.
- Adicione limites de requisições e troque o JSON por um banco de dados de verdade.
- Chamadas em grupo usam conexão direta entre todos (malha): ideal até ~6 pessoas.
