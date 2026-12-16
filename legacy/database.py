import sqlite3
import os
import openpyxl
from werkzeug.security import generate_password_hash

DB_PATH = os.path.join(os.path.dirname(__file__), 'spider_tech.db')


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    c = conn.cursor()

    c.executescript('''
        CREATE TABLE IF NOT EXISTS usuarios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            senha_hash TEXT NOT NULL,
            cargo TEXT DEFAULT 'Administrador',
            telefone TEXT,
            ativo INTEGER DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS configuracoes_empresa (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome_fantasia TEXT DEFAULT 'Spider Tech',
            razao_social TEXT DEFAULT 'Spider Tech Manutenção & Informática Ltda',
            cnpj TEXT DEFAULT '00.000.000/0001-00',
            telefone TEXT DEFAULT '(67) 3333-0000',
            whatsapp TEXT DEFAULT '(67) 99999-0000',
            email TEXT DEFAULT 'contato@spidertech.com.br',
            endereco TEXT DEFAULT 'Rua Principal, 100 - Centro',
            cidade TEXT DEFAULT 'Campo Grande',
            uf TEXT DEFAULT 'MS',
            cep TEXT DEFAULT '79000-000',
            termo_garantia TEXT DEFAULT 'Garantia de 90 dias conforme Art. 26 do Código de Defesa do Consumidor. A garantia cobre exclusivamente o serviço executado e peças substituídas descritas nesta OS. Não nos responsabilizamos por danos causados por quedas, umidade, sobretensão elétrica ou lacre violado.'
        );

        CREATE TABLE IF NOT EXISTS clientes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            tipo TEXT DEFAULT 'Cliente',
            documento TEXT,
            telefone TEXT,
            email TEXT,
            cep TEXT,
            rua TEXT,
            numero TEXT,
            bairro TEXT,
            cidade TEXT,
            uf TEXT,
            observacoes TEXT,
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS produtos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            codigo_barras TEXT,
            categoria TEXT DEFAULT 'Geral',
            preco_custo REAL DEFAULT 0.0,
            preco_venda REAL DEFAULT 0.0,
            estoque INTEGER DEFAULT 0,
            estoque_minimo INTEGER DEFAULT 2,
            unidade TEXT DEFAULT 'UN',
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS servicos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            categoria TEXT DEFAULT 'Assistência',
            preco REAL DEFAULT 0.0,
            descricao TEXT
        );

        CREATE TABLE IF NOT EXISTS garantias (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            texto_termo TEXT NOT NULL,
            dias INTEGER DEFAULT 90
        );

        CREATE TABLE IF NOT EXISTS ordens_servico (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cliente_id INTEGER NOT NULL,
            tecnico_id INTEGER,
            status TEXT DEFAULT 'Aguardando Análise',
            prioridade TEXT DEFAULT 'Normal',
            data_inicial TEXT,
            data_final TEXT,
            equipamento TEXT NOT NULL,
            marca_modelo TEXT,
            serial_imei TEXT,
            defeito TEXT,
            laudo_tecnico TEXT,
            observacoes TEXT,
            garantia_dias INTEGER DEFAULT 90,
            valor_produtos REAL DEFAULT 0.0,
            valor_servicos REAL DEFAULT 0.0,
            desconto REAL DEFAULT 0.0,
            valor_total REAL DEFAULT 0.0,
            faturado INTEGER DEFAULT 0,
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id)
        );

        CREATE TABLE IF NOT EXISTS os_produtos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            os_id INTEGER NOT NULL,
            produto_id INTEGER NOT NULL,
            quantidade INTEGER DEFAULT 1,
            preco_unitario REAL DEFAULT 0.0,
            subtotal REAL DEFAULT 0.0,
            FOREIGN KEY (os_id) REFERENCES ordens_servico(id) ON DELETE CASCADE,
            FOREIGN KEY (produto_id) REFERENCES produtos(id)
        );

        CREATE TABLE IF NOT EXISTS os_servicos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            os_id INTEGER NOT NULL,
            servico_id INTEGER NOT NULL,
            quantidade INTEGER DEFAULT 1,
            preco_unitario REAL DEFAULT 0.0,
            subtotal REAL DEFAULT 0.0,
            FOREIGN KEY (os_id) REFERENCES ordens_servico(id) ON DELETE CASCADE,
            FOREIGN KEY (servico_id) REFERENCES servicos(id)
        );

        CREATE TABLE IF NOT EXISTS vendas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            cliente_id INTEGER,
            usuario_id INTEGER,
            data_venda TEXT DEFAULT CURRENT_TIMESTAMP,
            forma_pagamento TEXT DEFAULT 'Dinheiro',
            valor_produtos REAL DEFAULT 0.0,
            desconto REAL DEFAULT 0.0,
            valor_total REAL DEFAULT 0.0,
            observacoes TEXT,
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (cliente_id) REFERENCES clientes(id)
        );

        CREATE TABLE IF NOT EXISTS vendas_itens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            venda_id INTEGER NOT NULL,
            produto_id INTEGER NOT NULL,
            quantidade INTEGER DEFAULT 1,
            preco_unitario REAL DEFAULT 0.0,
            subtotal REAL DEFAULT 0.0,
            FOREIGN KEY (venda_id) REFERENCES vendas(id) ON DELETE CASCADE,
            FOREIGN KEY (produto_id) REFERENCES produtos(id)
        );

        CREATE TABLE IF NOT EXISTS lancamentos_financeiros (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tipo TEXT NOT NULL, -- Receita ou Despesa
            descricao TEXT NOT NULL,
            categoria TEXT DEFAULT 'Geral',
            valor REAL DEFAULT 0.0,
            data_vencimento TEXT,
            data_pagamento TEXT,
            status TEXT DEFAULT 'Pendente', -- Pago ou Pendente
            forma_pagamento TEXT DEFAULT 'Dinheiro',
            cliente_id INTEGER,
            os_id INTEGER,
            venda_id INTEGER,
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS whatsapp_kanban (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL,
            telefone TEXT NOT NULL,
            coluna TEXT DEFAULT 'Principal',
            ultima_mensagem TEXT,
            notas TEXT,
            atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS whatsapp_kanban_colunas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT NOT NULL UNIQUE,
            ordem INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS google_contacts_auth (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            client_id TEXT DEFAULT '',
            client_secret TEXT DEFAULT '',
            access_token TEXT DEFAULT '',
            refresh_token TEXT DEFAULT '',
            token_expiry INTEGER DEFAULT 0,
            google_email TEXT DEFAULT '',
            atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    ''')

    # Seed configurações
    if c.execute('SELECT COUNT(*) FROM configuracoes_empresa').fetchone()[0] == 0:
        c.execute('INSERT INTO configuracoes_empresa (nome_fantasia) VALUES ("Spider Tech")')

    # Sem dados de exemplo: o sistema começa vazio (só configuração e colunas).
    if c.execute('SELECT COUNT(*) FROM whatsapp_kanban_colunas').fetchone()[0] == 0:
        c.execute("INSERT INTO whatsapp_kanban_colunas (nome, ordem) VALUES ('Principal', 0)")

    c.execute('INSERT OR IGNORE INTO google_contacts_auth (id) VALUES (1)')

    conn.commit()
    conn.close()
