import os
import atexit
import shutil
import socket
import subprocess
import threading
import time
import sqlite3
import urllib.parse
from datetime import datetime
from functools import wraps
from flask import (
    Flask, render_template, request, redirect, url_for,
    session, flash, jsonify, send_file, Response
)
from werkzeug.security import check_password_hash, generate_password_hash
from database import get_db, init_db, DB_PATH

app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY') or os.urandom(32)

init_db()


def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if 'user_id' not in session:
            return redirect(url_for('login'))
        return f(*args, **kwargs)
    return decorated


@app.context_processor
def inject_empresa():
    conn = get_db()
    empresa = conn.execute('SELECT * FROM configuracoes_empresa LIMIT 1').fetchone()
    conn.close()
    return {'empresa': empresa or {}}


# ==========================================
# AUTENTICAÇÃO
# ==========================================
@app.route('/login', methods=['GET', 'POST'])
def login():
    if request.method == 'POST':
        email = request.form.get('email', '').strip()
        senha = request.form.get('senha', '')
        conn = get_db()
        user = conn.execute('SELECT * FROM usuarios WHERE email = ? AND ativo = 1', (email,)).fetchone()
        conn.close()
        if user and check_password_hash(user['senha_hash'], senha):
            session['user_id'] = user['id']
            session['user_name'] = user['nome']
            session['user_cargo'] = user['cargo']
            return redirect(url_for('dashboard'))
        flash('Email ou senha inválidos.', 'danger')
    return render_template('login.html')


@app.route('/logout')
def logout():
    session.clear()
    return redirect(url_for('login'))


# ==========================================
# DASHBOARD
# ==========================================
@app.route('/')
@login_required
def dashboard():
    conn = get_db()

    # Estatísticas
    total_clientes = conn.execute('SELECT COUNT(*) FROM clientes').fetchone()[0]
    total_os_abertas = conn.execute("SELECT COUNT(*) FROM ordens_servico WHERE status NOT IN ('Finalizado', 'Cancelado')").fetchone()[0]
    total_produtos = conn.execute('SELECT COUNT(*) FROM produtos').fetchone()[0]

    # Financeiro do mês atual
    receitas_mes = conn.execute(
        "SELECT COALESCE(SUM(valor), 0) FROM lancamentos_financeiros WHERE tipo = 'Receita' AND status = 'Pago'"
    ).fetchone()[0]
    despesas_mes = conn.execute(
        "SELECT COALESCE(SUM(valor), 0) FROM lancamentos_financeiros WHERE tipo = 'Despesa' AND status = 'Pago'"
    ).fetchone()[0]
    saldo_mes = receitas_mes - despesas_mes

    # OS por status
    os_em_andamento = conn.execute('''
        SELECT o.*, c.nome as cliente_nome, u.nome as tecnico_nome 
        FROM ordens_servico o
        JOIN clientes c ON o.cliente_id = c.id
        LEFT JOIN usuarios u ON o.tecnico_id = u.id
        WHERE o.status = 'Em Andamento' 
        ORDER BY o.id DESC LIMIT 8
    ''').fetchall()

    os_aguardando = conn.execute('''
        SELECT o.*, c.nome as cliente_nome, u.nome as tecnico_nome 
        FROM ordens_servico o
        JOIN clientes c ON o.cliente_id = c.id
        LEFT JOIN usuarios u ON o.tecnico_id = u.id
        WHERE o.status IN ('Aguardando Análise', 'Aguardando Peças', 'Aguardando Aprovação')
        ORDER BY o.id DESC LIMIT 8
    ''').fetchall()

    # Estoque crítico
    estoque_baixo = conn.execute(
        'SELECT * FROM produtos WHERE estoque <= estoque_minimo ORDER BY estoque ASC LIMIT 8'
    ).fetchall()

    # Contadores de status de OS
    status_counts = {}
    for st in ['Orçamento', 'Aguardando Análise', 'Em Andamento', 'Aguardando Peças', 'Aguardando Aprovação', 'Finalizado']:
        count = conn.execute('SELECT COUNT(*) FROM ordens_servico WHERE status = ?', (st,)).fetchone()[0]
        status_counts[st] = count

    conn.close()

    return render_template(
        'dashboard.html',
        stats={
            'clientes': total_clientes,
            'os_abertas': total_os_abertas,
            'produtos': total_produtos,
            'receitas': receitas_mes,
            'despesas': despesas_mes,
            'saldo': saldo_mes,
        },
        os_em_andamento=os_em_andamento,
        os_aguardando=os_aguardando,
        estoque_baixo=estoque_baixo,
        status_counts=status_counts
    )


# ==========================================
# ORDENS DE SERVIÇO (OS)
# ==========================================
@app.route('/os')
@login_required
def os_list():
    status = request.args.get('status', '').strip()
    q = request.args.get('q', '').strip()
    page = int(request.args.get('page', 1))
    per_page = 20
    offset = (page - 1) * per_page

    conn = get_db()
    query = '''
        SELECT o.*, c.nome as cliente_nome, c.telefone as cliente_telefone, u.nome as tecnico_nome
        FROM ordens_servico o
        JOIN clientes c ON o.cliente_id = c.id
        LEFT JOIN usuarios u ON o.tecnico_id = u.id
        WHERE 1=1
    '''
    params = []
    if status:
        query += ' AND o.status = ?'
        params.append(status)
    if q:
        query += ' AND (c.nome LIKE ? OR o.equipamento LIKE ? OR o.marca_modelo LIKE ? OR o.id = ?)'
        params.extend([f'%{q}%', f'%{q}%', f'%{q}%', q if q.isdigit() else -1])

    count_query = query.replace('SELECT o.*, c.nome as cliente_nome, c.telefone as cliente_telefone, u.nome as tecnico_nome', 'SELECT COUNT(*)')
    total_records = conn.execute(count_query, params).fetchone()[0]

    query += ' ORDER BY o.id DESC LIMIT ? OFFSET ?'
    params.extend([per_page, offset])
    rows = conn.execute(query, params).fetchall()

    total_pages = (total_records + per_page - 1) // per_page
    conn.close()

    return render_template(
        'os_list.html',
        ordens=rows,
        status_filtro=status,
        q=q,
        page=page,
        total_pages=total_pages,
        total_records=total_records
    )


@app.route('/os/adicionar', methods=['GET', 'POST'])
@login_required
def os_adicionar():
    conn = get_db()
    if request.method == 'POST':
        cliente_id = request.form.get('cliente_id')
        tecnico_id = request.form.get('tecnico_id') or None
        status = request.form.get('status', 'Aguardando Análise')
        prioridade = request.form.get('prioridade', 'Normal')
        data_inicial = request.form.get('data_inicial') or datetime.now().strftime('%Y-%m-%d')
        data_final = request.form.get('data_final') or None
        equipamento = request.form.get('equipamento', '').strip()
        marca_modelo = request.form.get('marca_modelo', '').strip()
        serial_imei = request.form.get('serial_imei', '').strip()
        defeito = request.form.get('defeito', '').strip()
        laudo_tecnico = request.form.get('laudo_tecnico', '').strip()
        observacoes = request.form.get('observacoes', '').strip()
        garantia_dias = int(request.form.get('garantia_dias') or 90)
        desconto = float(request.form.get('desconto') or 0.0)

        c = conn.cursor()
        c.execute('''
            INSERT INTO ordens_servico 
            (cliente_id, tecnico_id, status, prioridade, data_inicial, data_final, equipamento, marca_modelo, serial_imei, defeito, laudo_tecnico, observacoes, garantia_dias, desconto, valor_total)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ''', (cliente_id, tecnico_id, status, prioridade, data_inicial, data_final, equipamento, marca_modelo, serial_imei, defeito, laudo_tecnico, observacoes, garantia_dias, desconto, 0.0))
        os_id = c.lastrowid

        # Salvar produtos vinculados
        prod_ids = request.form.getlist('produto_id[]')
        prod_qtds = request.form.getlist('produto_qtd[]')
        prod_precos = request.form.getlist('produto_preco[]')
        total_produtos = 0.0

        for p_id, p_qtd, p_pr in zip(prod_ids, prod_qtds, prod_precos):
            if p_id and int(p_qtd) > 0:
                p_qtd = int(p_qtd)
                p_pr = float(p_pr)
                subtotal = p_qtd * p_pr
                total_produtos += subtotal
                c.execute('INSERT INTO os_produtos (os_id, produto_id, quantidade, preco_unitario, subtotal) VALUES (?, ?, ?, ?, ?)', (os_id, p_id, p_qtd, p_pr, subtotal))
                c.execute('UPDATE produtos SET estoque = estoque - ? WHERE id = ?', (p_qtd, p_id))

        # Salvar serviços vinculados
        serv_ids = request.form.getlist('servico_id[]')
        serv_qtds = request.form.getlist('servico_qtd[]')
        serv_precos = request.form.getlist('servico_preco[]')
        total_servicos = 0.0

        for s_id, s_qtd, s_pr in zip(serv_ids, serv_qtds, serv_precos):
            if s_id and int(s_qtd) > 0:
                s_qtd = int(s_qtd)
                s_pr = float(s_pr)
                subtotal = s_qtd * s_pr
                total_servicos += subtotal
                c.execute('INSERT INTO os_servicos (os_id, servico_id, quantidade, preco_unitario, subtotal) VALUES (?, ?, ?, ?, ?)', (os_id, s_id, s_qtd, s_pr, subtotal))

        valor_total = max(0.0, (total_produtos + total_servicos) - desconto)
        c.execute('UPDATE ordens_servico SET valor_produtos = ?, valor_servicos = ?, valor_total = ? WHERE id = ?', (total_produtos, total_servicos, valor_total, os_id))

        # Se criada como Finalizado, criar lançamento financeiro a receber/recebido
        if status == 'Finalizado':
            c.execute('''
                INSERT INTO lancamentos_financeiros (tipo, descricao, categoria, valor, data_vencimento, data_pagamento, status, forma_pagamento, cliente_id, os_id)
                VALUES ('Receita', ?, 'Ordem de Serviço', ?, ?, ?, 'Pago', 'Pix', ?, ?)
            ''', (f'OS #{os_id} - {equipamento}', valor_total, data_inicial, data_inicial, cliente_id, os_id))
            c.execute('UPDATE ordens_servico SET faturado = 1 WHERE id = ?', (os_id,))

        conn.commit()
        conn.close()
        flash(f'Ordem de Serviço #{os_id} criada com sucesso!', 'success')
        return redirect(url_for('os_visualizar', id=os_id))

    clientes = conn.execute('SELECT id, nome, telefone FROM clientes ORDER BY nome ASC').fetchall()
    tecnicos = conn.execute('SELECT id, nome FROM usuarios WHERE ativo = 1 ORDER BY nome ASC').fetchall()
    produtos = conn.execute('SELECT id, nome, preco_venda, estoque FROM produtos WHERE estoque > 0 ORDER BY nome ASC').fetchall()
    servicos = conn.execute('SELECT id, nome, preco FROM servicos ORDER BY nome ASC').fetchall()
    garantias = conn.execute('SELECT * FROM garantias ORDER BY dias ASC').fetchall()
    conn.close()

    return render_template(
        'os_adicionar.html',
        clientes=clientes,
        tecnicos=tecnicos,
        produtos=produtos,
        servicos=servicos,
        garantias=garantias,
        hoje=datetime.now().strftime('%Y-%m-%d')
    )


@app.route('/os/visualizar/<int:id>')
@login_required
def os_visualizar(id):
    conn = get_db()
    os_row = conn.execute('''
        SELECT o.*, c.nome as cliente_nome, c.telefone as cliente_telefone, c.email as cliente_email,
               c.rua as cliente_rua, c.numero as cliente_numero, c.bairro as cliente_bairro, c.cidade as cliente_cidade, c.uf as cliente_uf,
               u.nome as tecnico_nome
        FROM ordens_servico o
        JOIN clientes c ON o.cliente_id = c.id
        LEFT JOIN usuarios u ON o.tecnico_id = u.id
        WHERE o.id = ?
    ''', (id,)).fetchone()

    if not os_row:
        conn.close()
        flash('Ordem de serviço não encontrada.', 'warning')
        return redirect(url_for('os_list'))

    produtos_os = conn.execute('''
        SELECT op.*, p.nome as produto_nome, p.codigo_barras
        FROM os_produtos op
        JOIN produtos p ON op.produto_id = p.id
        WHERE op.os_id = ?
    ''', (id,)).fetchall()

    servicos_os = conn.execute('''
        SELECT os.*, s.nome as servico_nome
        FROM os_servicos os
        JOIN servicos s ON os.servico_id = s.id
        WHERE os.os_id = ?
    ''', (id,)).fetchall()

    lancamentos = conn.execute('SELECT * FROM lancamentos_financeiros WHERE os_id = ?', (id,)).fetchall()
    conn.close()

    return render_template(
        'os_visualizar.html',
        os=os_row,
        produtos=produtos_os,
        servicos=servicos_os,
        lancamentos=lancamentos
    )


@app.route('/os/editar/<int:id>', methods=['GET', 'POST'])
@login_required
def os_editar(id):
    conn = get_db()
    os_row = conn.execute('SELECT * FROM ordens_servico WHERE id = ?', (id,)).fetchone()
    if not os_row:
        conn.close()
        return redirect(url_for('os_list'))

    if request.method == 'POST':
        status = request.form.get('status')
        prioridade = request.form.get('prioridade')
        tecnico_id = request.form.get('tecnico_id') or None
        data_final = request.form.get('data_final') or None
        equipamento = request.form.get('equipamento', '').strip()
        marca_modelo = request.form.get('marca_modelo', '').strip()
        serial_imei = request.form.get('serial_imei', '').strip()
        defeito = request.form.get('defeito', '').strip()
        laudo_tecnico = request.form.get('laudo_tecnico', '').strip()
        observacoes = request.form.get('observacoes', '').strip()
        garantia_dias = int(request.form.get('garantia_dias') or 90)
        desconto = float(request.form.get('desconto') or 0.0)

        c = conn.cursor()
        c.execute('''
            UPDATE ordens_servico SET
            status = ?, prioridade = ?, tecnico_id = ?, data_final = ?, equipamento = ?,
            marca_modelo = ?, serial_imei = ?, defeito = ?, laudo_tecnico = ?,
            observacoes = ?, garantia_dias = ?, desconto = ?
            WHERE id = ?
        ''', (status, prioridade, tecnico_id, data_final, equipamento, marca_modelo, serial_imei, defeito, laudo_tecnico, observacoes, garantia_dias, desconto, id))

        # Recalcular valor total
        tot_p = c.execute('SELECT COALESCE(SUM(subtotal), 0) FROM os_produtos WHERE os_id = ?', (id,)).fetchone()[0]
        tot_s = c.execute('SELECT COALESCE(SUM(subtotal), 0) FROM os_servicos WHERE os_id = ?', (id,)).fetchone()[0]
        v_total = max(0.0, (tot_p + tot_s) - desconto)
        c.execute('UPDATE ordens_servico SET valor_produtos = ?, valor_servicos = ?, valor_total = ? WHERE id = ?', (tot_p, tot_s, v_total, id))

        # Se alterou para finalizado e não faturou
        if status == 'Finalizado' and not os_row['faturado']:
            c.execute('''
                INSERT INTO lancamentos_financeiros (tipo, descricao, categoria, valor, data_vencimento, data_pagamento, status, forma_pagamento, cliente_id, os_id)
                VALUES ('Receita', ?, 'Ordem de Serviço', ?, ?, ?, 'Pago', 'Pix', ?, ?)
            ''', (f'OS #{id} - {equipamento}', v_total, datetime.now().strftime('%Y-%m-%d'), datetime.now().strftime('%Y-%m-%d'), os_row['cliente_id'], id))
            c.execute('UPDATE ordens_servico SET faturado = 1 WHERE id = ?', (id,))

        conn.commit()
        conn.close()
        flash(f'OS #{id} atualizada com sucesso!', 'success')
        return redirect(url_for('os_visualizar', id=id))

    tecnicos = conn.execute('SELECT id, nome FROM usuarios WHERE ativo = 1').fetchall()
    garantias = conn.execute('SELECT * FROM garantias').fetchall()
    produtos = conn.execute('SELECT id, nome, preco_venda, estoque FROM produtos WHERE estoque > 0').fetchall()
    servicos = conn.execute('SELECT id, nome, preco FROM servicos').fetchall()
    produtos_os = conn.execute('''
        SELECT op.*, p.nome as produto_nome FROM os_produtos op JOIN produtos p ON op.produto_id = p.id WHERE op.os_id = ?
    ''', (id,)).fetchall()
    servicos_os = conn.execute('''
        SELECT os.*, s.nome as servico_nome FROM os_servicos os JOIN servicos s ON os.servico_id = s.id WHERE os.os_id = ?
    ''', (id,)).fetchall()
    conn.close()

    return render_template(
        'os_editar.html',
        os=os_row,
        tecnicos=tecnicos,
        garantias=garantias,
        produtos=produtos,
        servicos=servicos,
        produtos_os=produtos_os,
        servicos_os=servicos_os
    )


@app.route('/os/adicionar_item/<int:os_id>', methods=['POST'])
@login_required
def os_adicionar_item(os_id):
    tipo = request.form.get('tipo')
    conn = get_db()
    c = conn.cursor()
    if tipo == 'produto':
        prod_id = request.form.get('produto_id')
        qtd = int(request.form.get('quantidade') or 1)
        prod = conn.execute('SELECT preco_venda FROM produtos WHERE id = ?', (prod_id,)).fetchone()
        if prod and qtd > 0:
            preco = prod['preco_venda']
            subtotal = qtd * preco
            c.execute('INSERT INTO os_produtos (os_id, produto_id, quantidade, preco_unitario, subtotal) VALUES (?, ?, ?, ?, ?)', (os_id, prod_id, qtd, preco, subtotal))
            c.execute('UPDATE produtos SET estoque = estoque - ? WHERE id = ?', (qtd, prod_id))
    elif tipo == 'servico':
        serv_id = request.form.get('servico_id')
        qtd = int(request.form.get('quantidade') or 1)
        serv = conn.execute('SELECT preco FROM servicos WHERE id = ?', (serv_id,)).fetchone()
        if serv and qtd > 0:
            preco = serv['preco']
            subtotal = qtd * preco
            c.execute('INSERT INTO os_servicos (os_id, servico_id, quantidade, preco_unitario, subtotal) VALUES (?, ?, ?, ?, ?)', (os_id, serv_id, qtd, preco, subtotal))

    # Recalcular
    tot_p = c.execute('SELECT COALESCE(SUM(subtotal), 0) FROM os_produtos WHERE os_id = ?', (os_id,)).fetchone()[0]
    tot_s = c.execute('SELECT COALESCE(SUM(subtotal), 0) FROM os_servicos WHERE os_id = ?', (os_id,)).fetchone()[0]
    desconto = c.execute('SELECT desconto FROM ordens_servico WHERE id = ?', (os_id,)).fetchone()[0] or 0.0
    v_total = max(0.0, (tot_p + tot_s) - desconto)
    c.execute('UPDATE ordens_servico SET valor_produtos = ?, valor_servicos = ?, valor_total = ? WHERE id = ?', (tot_p, tot_s, v_total, os_id))
    conn.commit()
    conn.close()
    return redirect(url_for('os_editar', id=os_id))


@app.route('/os/remover_item/<int:os_id>/<string:tipo>/<int:item_id>', methods=['POST'])
@login_required
def os_remover_item(os_id, tipo, item_id):
    conn = get_db()
    c = conn.cursor()
    if tipo == 'produto':
        row = conn.execute('SELECT produto_id, quantidade FROM os_produtos WHERE id = ?', (item_id,)).fetchone()
        if row:
            c.execute('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', (row['quantidade'], row['produto_id']))
            c.execute('DELETE FROM os_produtos WHERE id = ?', (item_id,))
    elif tipo == 'servico':
        c.execute('DELETE FROM os_servicos WHERE id = ?', (item_id,))

    tot_p = c.execute('SELECT COALESCE(SUM(subtotal), 0) FROM os_produtos WHERE os_id = ?', (os_id,)).fetchone()[0]
    tot_s = c.execute('SELECT COALESCE(SUM(subtotal), 0) FROM os_servicos WHERE os_id = ?', (os_id,)).fetchone()[0]
    desconto = c.execute('SELECT desconto FROM ordens_servico WHERE id = ?', (os_id,)).fetchone()[0] or 0.0
    v_total = max(0.0, (tot_p + tot_s) - desconto)
    c.execute('UPDATE ordens_servico SET valor_produtos = ?, valor_servicos = ?, valor_total = ? WHERE id = ?', (tot_p, tot_s, v_total, os_id))
    conn.commit()
    conn.close()
    return redirect(url_for('os_editar', id=os_id))


@app.route('/os/excluir/<int:id>', methods=['POST'])
@login_required
def os_excluir(id):
    conn = get_db()
    c = conn.cursor()
    itens_prod = c.execute('SELECT produto_id, quantidade FROM os_produtos WHERE os_id = ?', (id,)).fetchall()
    for item in itens_prod:
        c.execute('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', (item['quantidade'], item['produto_id']))
    c.execute('DELETE FROM os_produtos WHERE os_id = ?', (id,))
    c.execute('DELETE FROM os_servicos WHERE os_id = ?', (id,))
    c.execute('DELETE FROM lancamentos_financeiros WHERE os_id = ?', (id,))
    c.execute('DELETE FROM ordens_servico WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    flash(f'OS #{id} excluída com sucesso.', 'info')
    return redirect(url_for('os_list'))


@app.route('/os/imprimir/<int:id>')
@login_required
def os_imprimir(id):
    conn = get_db()
    os_row = conn.execute('''
        SELECT o.*, c.nome as cliente_nome, c.telefone as cliente_telefone, c.documento as cliente_documento,
               c.rua as cliente_rua, c.numero as cliente_numero, c.bairro as cliente_bairro, c.cidade as cliente_cidade, c.uf as cliente_uf,
               u.nome as tecnico_nome
        FROM ordens_servico o
        JOIN clientes c ON o.cliente_id = c.id
        LEFT JOIN usuarios u ON o.tecnico_id = u.id
        WHERE o.id = ?
    ''', (id,)).fetchone()
    produtos = conn.execute('SELECT op.*, p.nome as produto_nome FROM os_produtos op JOIN produtos p ON op.produto_id = p.id WHERE op.os_id = ?', (id,)).fetchall()
    servicos = conn.execute('SELECT os.*, s.nome as servico_nome FROM os_servicos os JOIN servicos s ON os.servico_id = s.id WHERE os.os_id = ?', (id,)).fetchall()
    conn.close()
    return render_template('os_imprimir.html', os=os_row, produtos=produtos, servicos=servicos)


def _pdf_safe(val):
    if val is None:
        return '-'
    return str(val).encode('latin-1', 'replace').decode('latin-1')


def gerar_pdf_orcamento_os(os_id):
    from fpdf import FPDF

    conn = get_db()
    os_row = conn.execute('''
        SELECT o.*, c.nome as cliente_nome, c.telefone as cliente_telefone, c.documento as cliente_documento,
               c.rua as cliente_rua, c.numero as cliente_numero, c.bairro as cliente_bairro,
               c.cidade as cliente_cidade, c.uf as cliente_uf, u.nome as tecnico_nome
        FROM ordens_servico o
        JOIN clientes c ON o.cliente_id = c.id
        LEFT JOIN usuarios u ON o.tecnico_id = u.id
        WHERE o.id = ?
    ''', (os_id,)).fetchone()
    if not os_row:
        conn.close()
        return None, None
    produtos = conn.execute('SELECT op.*, p.nome as produto_nome FROM os_produtos op JOIN produtos p ON op.produto_id = p.id WHERE op.os_id = ?', (os_id,)).fetchall()
    servicos = conn.execute('SELECT os.*, s.nome as servico_nome FROM os_servicos os JOIN servicos s ON os.servico_id = s.id WHERE os.os_id = ?', (os_id,)).fetchall()
    empresa = conn.execute('SELECT * FROM configuracoes_empresa LIMIT 1').fetchone() or {}
    conn.close()

    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    # Cabeçalho
    logo_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static', 'img', 'spider-logo.png')
    if os.path.exists(logo_path):
        try:
            pdf.image(logo_path, x=12, y=10, h=18)
        except Exception:
            pass

    pdf.set_xy(34, 11)
    pdf.set_font('Helvetica', 'B', 15)
    pdf.set_text_color(29, 29, 31)
    pdf.cell(105, 7, _pdf_safe(empresa['nome_fantasia'] if 'nome_fantasia' in empresa.keys() and empresa['nome_fantasia'] else 'Spider Tech'), ln=1)

    pdf.set_x(34)
    pdf.set_font('Helvetica', '', 8.5)
    pdf.set_text_color(95, 99, 104)
    emp_info = []
    if 'cnpj' in empresa.keys() and empresa['cnpj']:
        emp_info.append(f"CNPJ: {empresa['cnpj']}")
    if 'whatsapp' in empresa.keys() and empresa['whatsapp']:
        emp_info.append(f"WhatsApp: {empresa['whatsapp']}")
    elif 'telefone' in empresa.keys() and empresa['telefone']:
        emp_info.append(f"Tel: {empresa['telefone']}")
    pdf.cell(105, 4.5, _pdf_safe(' | '.join(emp_info) or 'Assistência Técnica & Comercial'), ln=1)

    pdf.set_x(34)
    end_emp = ' - '.join(filter(None, [
        empresa['endereco'] if 'endereco' in empresa.keys() else '',
        empresa['cidade'] if 'cidade' in empresa.keys() else '',
        empresa['uf'] if 'uf' in empresa.keys() else ''
    ]))
    if end_emp:
        pdf.cell(105, 4.5, _pdf_safe(end_emp), ln=1)

    # Caixa Orçamento à direita
    pdf.set_xy(142, 11)
    pdf.set_fill_color(0, 122, 255)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font('Helvetica', 'B', 11)
    pdf.cell(56, 8, _pdf_safe(f'ORÇAMENTO #{os_id}'), border=0, ln=1, align='C', fill=True)
    pdf.set_x(142)
    pdf.set_text_color(80, 85, 92)
    pdf.set_font('Helvetica', '', 8.5)
    pdf.cell(56, 5, _pdf_safe(f"Emissão: {datetime.now().strftime('%d/%m/%Y')}"), align='C', ln=1)
    pdf.set_x(142)
    pdf.cell(56, 5, _pdf_safe(f"Status: {os_row['status']}"), align='C', ln=1)

    pdf.set_y(33)
    pdf.set_draw_color(220, 224, 232)
    pdf.line(10, 33, 200, 33)
    pdf.ln(4)

    # Cliente & Equipamento
    pdf.set_fill_color(244, 247, 252)
    pdf.set_text_color(29, 29, 31)
    pdf.set_font('Helvetica', 'B', 9.5)
    pdf.cell(93, 7, _pdf_safe('DADOS DO CLIENTE'), border=0, fill=True)
    pdf.cell(4, 7, '')
    pdf.cell(93, 7, _pdf_safe('EQUIPAMENTO / ATENDIMENTO'), border=0, fill=True, ln=1)

    pdf.set_font('Helvetica', '', 8.8)
    y_start = pdf.get_y() + 1
    pdf.set_xy(10, y_start)
    end_cli = ' '.join(filter(None, [os_row['cliente_rua'] or '', os_row['cliente_numero'] or '', os_row['cliente_bairro'] or '']))
    if os_row['cliente_cidade']:
        end_cli += f" - {os_row['cliente_cidade']}/{os_row['cliente_uf'] or ''}"
    pdf.multi_cell(93, 4.8, _pdf_safe(
        f"Nome: {os_row['cliente_nome']}\n"
        f"Telefone: {os_row['cliente_telefone'] or '-'}\n"
        f"CPF/CNPJ: {os_row['cliente_documento'] or '-'}\n"
        f"Endereço: {end_cli.strip() or '-'}"
    ))
    y_after_cli = pdf.get_y()

    pdf.set_xy(107, y_start)
    pdf.multi_cell(93, 4.8, _pdf_safe(
        f"Equipamento: {os_row['equipamento']}\n"
        f"Marca/Modelo: {os_row['marca_modelo'] or '-'}\n"
        f"Serial/IMEI: {os_row['serial_imei'] or '-'}\n"
        f"Técnico: {os_row['tecnico_nome'] or 'Equipe Técnica'} | Garantia: {os_row['garantia_dias']} dias"
    ))
    pdf.set_y(max(y_after_cli, pdf.get_y()) + 4)

    # Defeito e Laudo
    pdf.set_font('Helvetica', 'B', 9)
    pdf.cell(190, 6, _pdf_safe('DEFEITO RELATADO'), ln=1)
    pdf.set_font('Helvetica', '', 8.8)
    pdf.multi_cell(190, 4.8, _pdf_safe(os_row['defeito'] or '-'))
    pdf.ln(2)

    if os_row['laudo_tecnico']:
        pdf.set_font('Helvetica', 'B', 9)
        pdf.cell(190, 6, _pdf_safe('LAUDO TÉCNICO / SOLUÇÃO PROPOSTA'), ln=1)
        pdf.set_font('Helvetica', '', 8.8)
        pdf.multi_cell(190, 4.8, _pdf_safe(os_row['laudo_tecnico']))
        pdf.ln(3)

    # Tabela de Itens do Orçamento
    pdf.set_fill_color(29, 41, 61)
    pdf.set_text_color(255, 255, 255)
    pdf.set_font('Helvetica', 'B', 8.8)
    pdf.cell(98, 7, _pdf_safe('DESCRIÇÃO (PEÇAS / SERVIÇOS)'), border=0, fill=True)
    pdf.cell(24, 7, _pdf_safe('TIPO'), border=0, align='C', fill=True)
    pdf.cell(16, 7, _pdf_safe('QTD'), border=0, align='C', fill=True)
    pdf.cell(26, 7, _pdf_safe('UNIT.'), border=0, align='R', fill=True)
    pdf.cell(26, 7, _pdf_safe('SUBTOTAL'), border=0, align='R', fill=True, ln=1)

    pdf.set_text_color(29, 29, 31)
    pdf.set_font('Helvetica', '', 8.6)
    row_idx = 0
    for p in produtos:
        fill = (row_idx % 2 == 1)
        pdf.set_fill_color(248, 250, 252)
        pdf.cell(98, 6.5, _pdf_safe(p['produto_nome']), border='B', fill=fill)
        pdf.cell(24, 6.5, _pdf_safe('Peça'), border='B', align='C', fill=fill)
        pdf.cell(16, 6.5, str(p['quantidade']), border='B', align='C', fill=fill)
        pdf.cell(26, 6.5, f"R$ {p['preco_unitario']:.2f}", border='B', align='R', fill=fill)
        pdf.cell(26, 6.5, f"R$ {p['subtotal']:.2f}", border='B', align='R', fill=fill, ln=1)
        row_idx += 1

    for s in servicos:
        fill = (row_idx % 2 == 1)
        pdf.set_fill_color(248, 250, 252)
        pdf.cell(98, 6.5, _pdf_safe(s['servico_nome']), border='B', fill=fill)
        pdf.cell(24, 6.5, _pdf_safe('Serviço'), border='B', align='C', fill=fill)
        pdf.cell(16, 6.5, str(s['quantidade']), border='B', align='C', fill=fill)
        pdf.cell(26, 6.5, f"R$ {s['preco_unitario']:.2f}", border='B', align='R', fill=fill)
        pdf.cell(26, 6.5, f"R$ {s['subtotal']:.2f}", border='B', align='R', fill=fill, ln=1)
        row_idx += 1

    if row_idx == 0:
        pdf.cell(190, 7, _pdf_safe('Nenhum item lançado até o momento.'), border='B', align='C', ln=1)

    pdf.ln(4)
    # Totais
    pdf.set_font('Helvetica', '', 9)
    pdf.cell(140, 5.5, _pdf_safe('Total Peças:'), align='R')
    pdf.cell(50, 5.5, f"R$ {os_row['valor_produtos']:.2f}", align='R', ln=1)
    pdf.cell(140, 5.5, _pdf_safe('Total Serviços:'), align='R')
    pdf.cell(50, 5.5, f"R$ {os_row['valor_servicos']:.2f}", align='R', ln=1)
    if (os_row['desconto'] or 0) > 0:
        pdf.set_text_color(200, 40, 40)
        pdf.cell(140, 5.5, _pdf_safe('Desconto:'), align='R')
        pdf.cell(50, 5.5, f"- R$ {os_row['desconto']:.2f}", align='R', ln=1)

    pdf.set_text_color(0, 102, 214)
    pdf.set_font('Helvetica', 'B', 12)
    pdf.cell(140, 8, _pdf_safe('VALOR TOTAL DO ORÇAMENTO:'), align='R')
    pdf.cell(50, 8, f"R$ {os_row['valor_total']:.2f}", align='R', ln=1)

    termo = empresa['termo_garantia'] if 'termo_garantia' in empresa.keys() and empresa['termo_garantia'] else ''
    if termo:
        pdf.ln(5)
        pdf.set_text_color(100, 105, 112)
        pdf.set_font('Helvetica', 'I', 7.8)
        pdf.multi_cell(190, 4, _pdf_safe(f"Observações / Garantia: {termo}"))

    raw_out = pdf.output()
    pdf_bytes = bytes(raw_out) if isinstance(raw_out, (bytes, bytearray)) else raw_out.encode('latin-1')
    return pdf_bytes, f'Orcamento_OS_{os_id}.pdf'


@app.route('/os/orcamento_pdf/<int:id>')
@login_required
def os_orcamento_pdf(id):
    pdf_bytes, filename = gerar_pdf_orcamento_os(id)
    if not pdf_bytes:
        return redirect(url_for('os_list'))
    return Response(pdf_bytes, status=200, mimetype='application/pdf', headers={'Content-Disposition': f'inline; filename="{filename}"'})


@app.route('/os/whatsapp_dados/<int:id>')
@login_required
def os_whatsapp_dados(id):
    conn = get_db()
    os_row = conn.execute('''
        SELECT o.*, c.nome as cliente_nome, c.telefone as cliente_telefone, u.nome as tecnico_nome
        FROM ordens_servico o
        JOIN clientes c ON o.cliente_id = c.id
        LEFT JOIN usuarios u ON o.tecnico_id = u.id
        WHERE o.id = ?
    ''', (id,)).fetchone()
    if not os_row:
        conn.close()
        return jsonify({'ok': False, 'error': 'OS não encontrada.'}), 404
    produtos = conn.execute('SELECT p.nome as produto_nome FROM os_produtos op JOIN produtos p ON op.produto_id = p.id WHERE op.os_id = ?', (id,)).fetchall()
    servicos = conn.execute('SELECT s.nome as servico_nome FROM os_servicos os JOIN servicos s ON os.servico_id = s.id WHERE os.os_id = ?', (id,)).fetchall()
    empresa = conn.execute('SELECT nome_fantasia FROM configuracoes_empresa LIMIT 1').fetchone()
    conn.close()

    nome_empresa = empresa['nome_fantasia'] if empresa and empresa['nome_fantasia'] else 'Spider Tech'
    linhas = [
        f"Olá, *{os_row['cliente_nome']}*! Aqui é da *{nome_empresa}*.",
        "",
        f"📋 *Resumo da Ordem de Serviço #{os_row['id']}*",
        f"💻 *Equipamento:* {os_row['equipamento']}" + (f" ({os_row['marca_modelo']})" if os_row['marca_modelo'] else ""),
    ]
    if os_row['serial_imei']:
        linhas.append(f"🔢 *Serial/IMEI:* {os_row['serial_imei']}")
    linhas.extend([
        f"📊 *Status:* {os_row['status']}",
        f"👨‍🔧 *Técnico:* {os_row['tecnico_nome'] or 'Equipe Técnica'}",
        f"⚠️ *Defeito Relatado:* {os_row['defeito'] or '-'}",
    ])
    if os_row['laudo_tecnico']:
        linhas.append(f"📝 *Laudo Técnico:* {os_row['laudo_tecnico']}")
    if produtos:
        nomes_p = ', '.join(p['produto_nome'] for p in produtos)
        linhas.append(f"\n📦 *Peças/Produtos:*\n{nomes_p} (R$ {os_row['valor_produtos']:.2f})")
    if servicos:
        nomes_s = ', '.join(s['servico_nome'] for s in servicos)
        linhas.append(f"\n🔧 *Serviços Executados:*\n{nomes_s} (R$ {os_row['valor_servicos']:.2f})")
    if (os_row['desconto'] or 0) > 0:
        linhas.append(f"\n🏷️ *Desconto:* R$ {os_row['desconto']:.2f}")
    linhas.extend([
        f"\n💰 *Valor Total:* R$ {os_row['valor_total']:.2f}",
        f"🛡️ *Garantia:* {os_row['garantia_dias']} dias",
        "",
        "Ficamos à disposição para qualquer dúvida!"
    ])

    return jsonify({
        'ok': True,
        'id': os_row['id'],
        'cliente_nome': os_row['cliente_nome'],
        'cliente_telefone': os_row['cliente_telefone'] or '',
        'equipamento': os_row['equipamento'],
        'marca_modelo': os_row['marca_modelo'] or '',
        'status': os_row['status'],
        'tecnico_nome': os_row['tecnico_nome'] or 'Não definido',
        'garantia_dias': os_row['garantia_dias'],
        'valor_produtos': os_row['valor_produtos'] or 0.0,
        'valor_servicos': os_row['valor_servicos'] or 0.0,
        'valor_total': os_row['valor_total'] or 0.0,
        'template': '\n'.join(linhas)
    })


@app.route('/os/whatsapp_enviar/<int:id>', methods=['POST'])
@login_required
def os_whatsapp_enviar(id):
    import base64
    data = request.get_json() or {}
    to = (data.get('to') or '').strip()
    message = (data.get('message') or '').strip()
    enviar_pdf = data.get('enviar_pdf', True)

    if not to or not message:
        return jsonify({'ok': False, 'error': 'Telefone e mensagem são obrigatórios.'}), 400

    res_txt = call_whatsapp_service('/send', method='POST', data={'to': to, 'message': message})
    if not res_txt.get('ok'):
        return jsonify(res_txt), 400

    pdf_sent = False
    if enviar_pdf:
        pdf_bytes, filename = gerar_pdf_orcamento_os(id)
        if pdf_bytes:
            res_pdf = call_whatsapp_service('/send-media', method='POST', data={
                'to': to,
                'mimetype': 'application/pdf',
                'fileName': filename,
                'dataBase64': base64.b64encode(pdf_bytes).decode('ascii'),
                'caption': f'Orçamento em PDF - OS #{id}'
            }, timeout=25)
            pdf_sent = bool(res_pdf.get('ok'))

    return jsonify({'ok': True, 'pdf_sent': pdf_sent})


@app.route('/os/whatsapp/<int:id>')
@login_required
def os_whatsapp(id):
    conn = get_db()
    os_row = conn.execute('''
        SELECT o.*, c.nome as cliente_nome, c.telefone as cliente_telefone 
        FROM ordens_servico o JOIN clientes c ON o.cliente_id = c.id WHERE o.id = ?
    ''', (id,)).fetchone()
    conn.close()

    if not os_row:
        return redirect(url_for('os_list'))

    phone = ''.join(filter(str.isdigit, os_row['cliente_telefone'] or ''))
    if len(phone) in (10, 11) and not phone.startswith('55'):
        phone = '55' + phone

    msg = f"Olá, *{os_row['cliente_nome']}*! Aqui é da *Spider Tech*.\n\n" \
          f"Atualização da sua *OS #{os_row['id']}*:\n" \
          f"🔧 *Equipamento:* {os_row['equipamento']}\n" \
          f"📊 *Status:* {os_row['status']}\n" \
          f"💰 *Valor Total:* R$ {os_row['valor_total']:.2f}\n\n"
    if os_row['laudo_tecnico']:
        msg += f"📝 *Laudo Técnico:* {os_row['laudo_tecnico']}\n\n"
    msg += "Ficamos à disposição para qualquer dúvida!"

    url = f"https://api.whatsapp.com/send?phone={phone}&text={urllib.parse.quote(msg)}"
    return redirect(url)


# ==========================================
# PDV & VENDAS
# ==========================================
@app.route('/pdv')
@login_required
def pdv():
    conn = get_db()
    clientes = conn.execute('SELECT id, nome, telefone FROM clientes ORDER BY nome ASC').fetchall()
    produtos = conn.execute('SELECT id, nome, codigo_barras, preco_venda, estoque FROM produtos WHERE estoque > 0 ORDER BY nome ASC').fetchall()
    conn.close()
    return render_template('pdv.html', clientes=clientes, produtos=produtos)


@app.route('/pdv/finalizar', methods=['POST'])
@login_required
def pdv_finalizar():
    data = request.get_json() or {}
    cliente_id = data.get('cliente_id') or 1
    forma_pagamento = data.get('forma_pagamento', 'Dinheiro')
    desconto = float(data.get('desconto') or 0.0)
    itens = data.get('itens', [])

    if not itens:
        return jsonify({'ok': False, 'msg': 'O carrinho está vazio.'}), 400

    conn = get_db()
    c = conn.cursor()

    total_produtos = 0.0
    for item in itens:
        p_id = item['id']
        qtd = int(item['qtd'])
        prod = conn.execute('SELECT preco_venda, estoque FROM produtos WHERE id = ?', (p_id,)).fetchone()
        if prod:
            total_produtos += prod['preco_venda'] * qtd

    valor_total = max(0.0, total_produtos - desconto)

    c.execute('''
        INSERT INTO vendas (cliente_id, usuario_id, forma_pagamento, valor_produtos, desconto, valor_total, observacoes)
        VALUES (?, ?, ?, ?, ?, ?, 'Venda PDV Balcão')
    ''', (cliente_id, session['user_id'], forma_pagamento, total_produtos, desconto, valor_total))
    venda_id = c.lastrowid

    for item in itens:
        p_id = item['id']
        qtd = int(item['qtd'])
        prod = conn.execute('SELECT preco_venda FROM produtos WHERE id = ?', (p_id,)).fetchone()
        subtotal = prod['preco_venda'] * qtd
        c.execute('INSERT INTO vendas_itens (venda_id, produto_id, quantidade, preco_unitario, subtotal) VALUES (?, ?, ?, ?, ?)', (venda_id, p_id, qtd, prod['preco_venda'], subtotal))
        c.execute('UPDATE produtos SET estoque = estoque - ? WHERE id = ?', (qtd, p_id))

    # Lançamento no financeiro
    c.execute('''
        INSERT INTO lancamentos_financeiros (tipo, descricao, categoria, valor, data_vencimento, data_pagamento, status, forma_pagamento, cliente_id, venda_id)
        VALUES ('Receita', ?, 'Vendas PDV', ?, ?, ?, 'Pago', ?, ?, ?)
    ''', (f'Venda PDV #{venda_id}', valor_total, datetime.now().strftime('%Y-%m-%d'), datetime.now().strftime('%Y-%m-%d'), forma_pagamento, cliente_id, venda_id))

    conn.commit()
    conn.close()
    return jsonify({'ok': True, 'venda_id': venda_id})


@app.route('/vendas')
@login_required
def vendas():
    conn = get_db()
    rows = conn.execute('''
        SELECT v.*, c.nome as cliente_nome, u.nome as vendedor_nome
        FROM vendas v
        LEFT JOIN clientes c ON v.cliente_id = c.id
        LEFT JOIN usuarios u ON v.usuario_id = u.id
        ORDER BY v.id DESC
    ''').fetchall()
    clientes_list = conn.execute('SELECT id, nome FROM clientes ORDER BY nome ASC').fetchall()
    conn.close()
    return render_template('vendas.html', vendas=rows, clientes=clientes_list)


@app.route('/vendas/editar/<int:id>', methods=['POST'])
@login_required
def vendas_editar(id):
    cliente_id = request.form.get('cliente_id') or None
    forma_pagamento = request.form.get('forma_pagamento', 'Dinheiro')
    desconto = float(request.form.get('desconto') or 0.0)
    observacoes = request.form.get('observacoes', '').strip()

    conn = get_db()
    c = conn.cursor()
    venda = c.execute('SELECT valor_produtos FROM vendas WHERE id = ?', (id,)).fetchone()
    if venda:
        valor_total = max(0.0, (venda['valor_produtos'] or 0.0) - desconto)
        c.execute('''
            UPDATE vendas SET cliente_id = ?, forma_pagamento = ?, desconto = ?, valor_total = ?, observacoes = ?
            WHERE id = ?
        ''', (cliente_id, forma_pagamento, desconto, valor_total, observacoes, id))
        c.execute('''
            UPDATE lancamentos_financeiros SET valor = ?, forma_pagamento = ?, cliente_id = ?
            WHERE venda_id = ?
        ''', (valor_total, forma_pagamento, cliente_id, id))
        conn.commit()
        flash(f'Venda #{id} atualizada com sucesso!', 'success')
    conn.close()
    return redirect(url_for('vendas'))


@app.route('/vendas/excluir/<int:id>', methods=['POST'])
@login_required
def vendas_excluir(id):
    conn = get_db()
    c = conn.cursor()
    itens = c.execute('SELECT produto_id, quantidade FROM vendas_itens WHERE venda_id = ?', (id,)).fetchall()
    for item in itens:
        c.execute('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', (item['quantidade'], item['produto_id']))
    c.execute('DELETE FROM vendas_itens WHERE venda_id = ?', (id,))
    c.execute('DELETE FROM lancamentos_financeiros WHERE venda_id = ?', (id,))
    c.execute('DELETE FROM vendas WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    flash(f'Venda #{id} excluída e estoque restaurado.', 'info')
    return redirect(url_for('vendas'))


@app.route('/vendas/imprimir/<int:id>')
@login_required
def vendas_imprimir(id):
    conn = get_db()
    venda = conn.execute('''
        SELECT v.*, c.nome as cliente_nome, c.documento as cliente_documento, u.nome as vendedor_nome
        FROM vendas v
        LEFT JOIN clientes c ON v.cliente_id = c.id
        LEFT JOIN usuarios u ON v.usuario_id = u.id
        WHERE v.id = ?
    ''', (id,)).fetchone()
    itens = conn.execute('''
        SELECT vi.*, p.nome as produto_nome, p.codigo_barras
        FROM vendas_itens vi
        JOIN produtos p ON vi.produto_id = p.id
        WHERE vi.venda_id = ?
    ''', (id,)).fetchall()
    conn.close()
    return render_template('venda_imprimir.html', venda=venda, itens=itens)


# ==========================================
# FINANCEIRO
# ==========================================
@app.route('/financeiro')
@login_required
def financeiro():
    tipo = request.args.get('tipo', '')
    status = request.args.get('status', '')

    conn = get_db()
    query = '''
        SELECT l.*, c.nome as cliente_nome 
        FROM lancamentos_financeiros l
        LEFT JOIN clientes c ON l.cliente_id = c.id
        WHERE 1=1
    '''
    params = []
    if tipo:
        query += ' AND l.tipo = ?'
        params.append(tipo)
    if status:
        query += ' AND l.status = ?'
        params.append(status)

    query += ' ORDER BY l.id DESC'
    lancamentos = conn.execute(query, params).fetchall()

    tot_receitas = conn.execute("SELECT COALESCE(SUM(valor), 0) FROM lancamentos_financeiros WHERE tipo = 'Receita' AND status = 'Pago'").fetchone()[0]
    tot_despesas = conn.execute("SELECT COALESCE(SUM(valor), 0) FROM lancamentos_financeiros WHERE tipo = 'Despesa' AND status = 'Pago'").fetchone()[0]
    a_receber = conn.execute("SELECT COALESCE(SUM(valor), 0) FROM lancamentos_financeiros WHERE tipo = 'Receita' AND status = 'Pendente'").fetchone()[0]
    a_pagar = conn.execute("SELECT COALESCE(SUM(valor), 0) FROM lancamentos_financeiros WHERE tipo = 'Despesa' AND status = 'Pendente'").fetchone()[0]

    clientes = conn.execute('SELECT id, nome FROM clientes ORDER BY nome ASC').fetchall()
    conn.close()

    return render_template(
        'financeiro.html',
        lancamentos=lancamentos,
        tot_receitas=tot_receitas,
        tot_despesas=tot_despesas,
        saldo=(tot_receitas - tot_despesas),
        a_receber=a_receber,
        a_pagar=a_pagar,
        clientes=clientes,
        tipo_filtro=tipo,
        status_filtro=status
    )


@app.route('/financeiro/adicionar', methods=['POST'])
@login_required
def financeiro_adicionar():
    tipo = request.form.get('tipo', 'Receita')
    descricao = request.form.get('descricao', '').strip()
    categoria = request.form.get('categoria', 'Geral')
    valor = float(request.form.get('valor') or 0.0)
    data_vencimento = request.form.get('data_vencimento') or datetime.now().strftime('%Y-%m-%d')
    forma_pagamento = request.form.get('forma_pagamento', 'Dinheiro')
    status = request.form.get('status', 'Pendente')
    cliente_id = request.form.get('cliente_id') or None
    data_pagamento = datetime.now().strftime('%Y-%m-%d') if status == 'Pago' else None

    if descricao and valor > 0:
        conn = get_db()
        conn.execute('''
            INSERT INTO lancamentos_financeiros (tipo, descricao, categoria, valor, data_vencimento, data_pagamento, status, forma_pagamento, cliente_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ''', (tipo, descricao, categoria, valor, data_vencimento, data_pagamento, status, forma_pagamento, cliente_id))
        conn.commit()
        conn.close()
        flash('Lançamento adicionado!', 'success')
    return redirect(url_for('financeiro'))


@app.route('/financeiro/status/<int:id>', methods=['POST'])
@login_required
def financeiro_status(id):
    conn = get_db()
    row = conn.execute('SELECT status FROM lancamentos_financeiros WHERE id = ?', (id,)).fetchone()
    if row:
        novo_status = 'Pendente' if row['status'] == 'Pago' else 'Pago'
        data_pag = datetime.now().strftime('%Y-%m-%d') if novo_status == 'Pago' else None
        conn.execute('UPDATE lancamentos_financeiros SET status = ?, data_pagamento = ? WHERE id = ?', (novo_status, data_pag, id))
        conn.commit()
    conn.close()
    return redirect(url_for('financeiro'))


@app.route('/financeiro/editar/<int:id>', methods=['POST'])
@login_required
def financeiro_editar(id):
    tipo = request.form.get('tipo', 'Receita')
    descricao = request.form.get('descricao', '').strip()
    categoria = request.form.get('categoria', 'Geral').strip()
    valor = float(request.form.get('valor') or 0.0)
    data_vencimento = request.form.get('data_vencimento') or datetime.now().strftime('%Y-%m-%d')
    forma_pagamento = request.form.get('forma_pagamento', 'Dinheiro')
    status = request.form.get('status', 'Pendente')
    cliente_id = request.form.get('cliente_id') or None

    if descricao and valor > 0:
        conn = get_db()
        atual = conn.execute('SELECT data_pagamento FROM lancamentos_financeiros WHERE id = ?', (id,)).fetchone()
        data_pagamento = (atual['data_pagamento'] if atual and atual['data_pagamento'] else datetime.now().strftime('%Y-%m-%d')) if status == 'Pago' else None
        conn.execute('''
            UPDATE lancamentos_financeiros
            SET tipo = ?, descricao = ?, categoria = ?, valor = ?, data_vencimento = ?, data_pagamento = ?, status = ?, forma_pagamento = ?, cliente_id = ?
            WHERE id = ?
        ''', (tipo, descricao, categoria, valor, data_vencimento, data_pagamento, status, forma_pagamento, cliente_id, id))
        conn.commit()
        conn.close()
        flash('Lançamento atualizado com sucesso!', 'success')
    return redirect(url_for('financeiro'))


@app.route('/financeiro/excluir/<int:id>', methods=['POST'])
@login_required
def financeiro_excluir(id):
    conn = get_db()
    conn.execute('DELETE FROM lancamentos_financeiros WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    flash('Lançamento excluído.', 'info')
    return redirect(url_for('financeiro'))


# ==========================================
# CLIENTES
# ==========================================
@app.route('/clientes')
@login_required
def clientes():
    q = request.args.get('q', '').strip()
    page = int(request.args.get('page', 1))
    per_page = 25
    offset = (page - 1) * per_page

    conn = get_db()
    if q:
        count = conn.execute('SELECT COUNT(*) FROM clientes WHERE nome LIKE ? OR telefone LIKE ? OR documento LIKE ?', (f'%{q}%', f'%{q}%', f'%{q}%')).fetchone()[0]
        rows = conn.execute('SELECT * FROM clientes WHERE nome LIKE ? OR telefone LIKE ? OR documento LIKE ? ORDER BY id DESC LIMIT ? OFFSET ?', (f'%{q}%', f'%{q}%', f'%{q}%', per_page, offset)).fetchall()
    else:
        count = conn.execute('SELECT COUNT(*) FROM clientes').fetchone()[0]
        rows = conn.execute('SELECT * FROM clientes ORDER BY id DESC LIMIT ? OFFSET ?', (per_page, offset)).fetchall()

    total_pages = (count + per_page - 1) // per_page
    conn.close()

    return render_template('clientes.html', clientes=rows, q=q, page=page, total_pages=total_pages, total_records=count)


@app.route('/clientes/visualizar/<int:id>')
@login_required
def clientes_visualizar(id):
    conn = get_db()
    cliente = conn.execute('SELECT * FROM clientes WHERE id = ?', (id,)).fetchone()
    if not cliente:
        conn.close()
        return redirect(url_for('clientes'))

    ordens = conn.execute('SELECT * FROM ordens_servico WHERE cliente_id = ? ORDER BY id DESC', (id,)).fetchall()
    vendas_cli = conn.execute('SELECT * FROM vendas WHERE cliente_id = ? ORDER BY id DESC', (id,)).fetchall()
    lancamentos = conn.execute('SELECT * FROM lancamentos_financeiros WHERE cliente_id = ? ORDER BY id DESC', (id,)).fetchall()
    conn.close()

    return render_template('cliente_visualizar.html', cliente=cliente, ordens=ordens, vendas=vendas_cli, lancamentos=lancamentos)


@app.route('/clientes/adicionar', methods=['POST'])
@login_required
def clientes_adicionar():
    nome = request.form.get('nome', '').strip()
    tipo = request.form.get('tipo', 'Cliente')
    documento = request.form.get('documento', '').strip()
    telefone = request.form.get('telefone', '').strip()
    email = request.form.get('email', '').strip()
    rua = request.form.get('rua', '').strip()
    numero = request.form.get('numero', '').strip()
    bairro = request.form.get('bairro', '').strip()
    cidade = request.form.get('cidade', '').strip()
    uf = request.form.get('uf', '').strip()
    observacoes = request.form.get('observacoes', '').strip()

    if nome:
        conn = get_db()
        conn.execute('''
            INSERT INTO clientes (nome, tipo, documento, telefone, email, rua, numero, bairro, cidade, uf, observacoes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ''', (nome, tipo, documento, telefone, email, rua, numero, bairro, cidade, uf, observacoes))
        conn.commit()
        conn.close()
        flash('Cliente cadastrado com sucesso!', 'success')
    return redirect(url_for('clientes'))


@app.route('/clientes/editar/<int:id>', methods=['POST'])
@login_required
def clientes_editar(id):
    nome = request.form.get('nome', '').strip()
    tipo = request.form.get('tipo', 'Cliente')
    documento = request.form.get('documento', '').strip()
    telefone = request.form.get('telefone', '').strip()
    email = request.form.get('email', '').strip()
    rua = request.form.get('rua', '').strip()
    numero = request.form.get('numero', '').strip()
    bairro = request.form.get('bairro', '').strip()
    cidade = request.form.get('cidade', '').strip()
    uf = request.form.get('uf', '').strip()
    observacoes = request.form.get('observacoes', '').strip()

    if nome:
        conn = get_db()
        conn.execute('''
            UPDATE clientes SET nome = ?, tipo = ?, documento = ?, telefone = ?, email = ?, rua = ?, numero = ?, bairro = ?, cidade = ?, uf = ?, observacoes = ?
            WHERE id = ?
        ''', (nome, tipo, documento, telefone, email, rua, numero, bairro, cidade, uf, observacoes, id))
        conn.commit()
        conn.close()
        flash('Cliente atualizado com sucesso!', 'success')
    next_url = request.form.get('next')
    if next_url:
        return redirect(next_url)
    return redirect(url_for('clientes'))


@app.route('/clientes/excluir/<int:id>', methods=['POST'])
@login_required
def clientes_excluir(id):
    conn = get_db()
    conn.execute('DELETE FROM clientes WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    flash('Cliente excluído.', 'info')
    return redirect(url_for('clientes'))


# ==========================================
# PRODUTOS & ESTOQUE
# ==========================================
@app.route('/produtos')
@login_required
def produtos():
    q = request.args.get('q', '').strip()
    conn = get_db()
    if q:
        rows = conn.execute('SELECT * FROM produtos WHERE nome LIKE ? OR codigo_barras LIKE ? ORDER BY nome ASC', (f'%{q}%', f'%{q}%')).fetchall()
    else:
        rows = conn.execute('SELECT * FROM produtos ORDER BY id DESC').fetchall()
    conn.close()
    return render_template('produtos.html', produtos=rows, q=q)


@app.route('/produtos/adicionar', methods=['POST'])
@login_required
def produtos_adicionar():
    nome = request.form.get('nome', '').strip()
    codigo_barras = request.form.get('codigo_barras', '').strip()
    categoria = request.form.get('categoria', 'Geral').strip()
    preco_custo = float(request.form.get('preco_custo') or 0.0)
    preco_venda = float(request.form.get('preco_venda') or 0.0)
    estoque = int(request.form.get('estoque') or 0)
    estoque_minimo = int(request.form.get('estoque_minimo') or 2)
    unidade = request.form.get('unidade', 'UN')

    if nome:
        conn = get_db()
        conn.execute('''
            INSERT INTO produtos (nome, codigo_barras, categoria, preco_custo, preco_venda, estoque, estoque_minimo, unidade)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ''', (nome, codigo_barras, categoria, preco_custo, preco_venda, estoque, estoque_minimo, unidade))
        conn.commit()
        conn.close()
        flash('Produto cadastrado com sucesso!', 'success')
    return redirect(url_for('produtos'))


@app.route('/produtos/ajustar_estoque/<int:id>', methods=['POST'])
@login_required
def produtos_ajustar_estoque(id):
    qtd = int(request.form.get('quantidade') or 0)
    tipo = request.form.get('tipo', 'adicionar')
    conn = get_db()
    if tipo == 'adicionar':
        conn.execute('UPDATE produtos SET estoque = estoque + ? WHERE id = ?', (qtd, id))
    else:
        conn.execute('UPDATE produtos SET estoque = MAX(0, estoque - ?) WHERE id = ?', (qtd, id))
    conn.commit()
    conn.close()
    flash('Estoque atualizado!', 'success')
    return redirect(url_for('produtos'))


@app.route('/produtos/editar/<int:id>', methods=['POST'])
@login_required
def produtos_editar(id):
    nome = request.form.get('nome', '').strip()
    codigo_barras = request.form.get('codigo_barras', '').strip()
    categoria = request.form.get('categoria', 'Geral').strip()
    preco_custo = float(request.form.get('preco_custo') or 0.0)
    preco_venda = float(request.form.get('preco_venda') or 0.0)
    estoque = int(request.form.get('estoque') or 0)
    estoque_minimo = int(request.form.get('estoque_minimo') or 2)
    unidade = request.form.get('unidade', 'UN')

    if nome:
        conn = get_db()
        conn.execute('''
            UPDATE produtos SET nome = ?, codigo_barras = ?, categoria = ?, preco_custo = ?, preco_venda = ?, estoque = ?, estoque_minimo = ?, unidade = ?
            WHERE id = ?
        ''', (nome, codigo_barras, categoria, preco_custo, preco_venda, estoque, estoque_minimo, unidade, id))
        conn.commit()
        conn.close()
        flash('Produto atualizado com sucesso!', 'success')
    return redirect(url_for('produtos'))


@app.route('/produtos/excluir/<int:id>', methods=['POST'])
@login_required
def produtos_excluir(id):
    conn = get_db()
    conn.execute('DELETE FROM produtos WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    flash('Produto removido.', 'info')
    return redirect(url_for('produtos'))


# ==========================================
# SERVIÇOS
# ==========================================
@app.route('/servicos')
@login_required
def servicos():
    conn = get_db()
    rows = conn.execute('SELECT * FROM servicos ORDER BY nome ASC').fetchall()
    conn.close()
    return render_template('servicos.html', servicos=rows)


@app.route('/servicos/adicionar', methods=['POST'])
@login_required
def servicos_adicionar():
    nome = request.form.get('nome', '').strip()
    categoria = request.form.get('categoria', 'Geral')
    preco = float(request.form.get('preco') or 0.0)
    descricao = request.form.get('descricao', '').strip()
    if nome:
        conn = get_db()
        conn.execute('INSERT INTO servicos (nome, categoria, preco, descricao) VALUES (?, ?, ?, ?)', (nome, categoria, preco, descricao))
        conn.commit()
        conn.close()
        flash('Serviço cadastrado com sucesso!', 'success')
    return redirect(url_for('servicos'))


@app.route('/servicos/editar/<int:id>', methods=['POST'])
@login_required
def servicos_editar(id):
    nome = request.form.get('nome', '').strip()
    categoria = request.form.get('categoria', 'Geral').strip()
    preco = float(request.form.get('preco') or 0.0)
    descricao = request.form.get('descricao', '').strip()
    if nome:
        conn = get_db()
        conn.execute('UPDATE servicos SET nome = ?, categoria = ?, preco = ?, descricao = ? WHERE id = ?', (nome, categoria, preco, descricao, id))
        conn.commit()
        conn.close()
        flash('Serviço atualizado com sucesso!', 'success')
    return redirect(url_for('servicos'))


@app.route('/servicos/excluir/<int:id>', methods=['POST'])
@login_required
def servicos_excluir(id):
    conn = get_db()
    conn.execute('DELETE FROM servicos WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    flash('Serviço removido.', 'info')
    return redirect(url_for('servicos'))


# ==========================================
# WHATSAPP KANBAN
# ==========================================
@app.route('/whatsapp')
@login_required
def whatsapp():
    return render_template('whatsapp.html')


@app.route('/whatsapp/colunas/adicionar', methods=['POST'])
@login_required
def whatsapp_colunas_adicionar():
    nome = request.form.get('nome', '').strip()
    if nome:
        conn = get_db()
        try:
            max_ordem = conn.execute('SELECT COALESCE(MAX(ordem), -1) FROM whatsapp_kanban_colunas').fetchone()[0]
            conn.execute('INSERT INTO whatsapp_kanban_colunas (nome, ordem) VALUES (?, ?)', (nome, max_ordem + 1))
            conn.commit()
            flash(f'Coluna "{nome}" adicionada!', 'success')
        except sqlite3.IntegrityError:
            flash('Já existe uma coluna com esse nome.', 'warning')
        conn.close()
    return redirect(url_for('whatsapp'))


@app.route('/whatsapp/colunas/editar/<int:id>', methods=['POST'])
@login_required
def whatsapp_colunas_editar(id):
    novo_nome = request.form.get('nome', '').strip()
    if novo_nome:
        conn = get_db()
        atual = conn.execute('SELECT nome FROM whatsapp_kanban_colunas WHERE id = ?', (id,)).fetchone()
        if atual:
            try:
                conn.execute('UPDATE whatsapp_kanban_colunas SET nome = ? WHERE id = ?', (novo_nome, id))
                conn.execute('UPDATE whatsapp_kanban SET coluna = ? WHERE coluna = ?', (novo_nome, atual['nome']))
                conn.commit()
                flash('Coluna renomeada com sucesso!', 'success')
            except sqlite3.IntegrityError:
                flash('Já existe outra coluna com esse nome.', 'warning')
        conn.close()
    return redirect(url_for('whatsapp'))


@app.route('/whatsapp/colunas/excluir/<int:id>', methods=['POST'])
@login_required
def whatsapp_colunas_excluir(id):
    conn = get_db()
    todas = conn.execute('SELECT id, nome FROM whatsapp_kanban_colunas ORDER BY ordem ASC, id ASC').fetchall()
    if len(todas) <= 1:
        conn.close()
        flash('É necessário manter pelo menos 1 coluna no Kanban.', 'warning')
        return redirect(url_for('whatsapp'))

    alvo = next((c for c in todas if c['id'] == id), None)
    if alvo:
        destino = next(c for c in todas if c['id'] != id)
        conn.execute('UPDATE whatsapp_kanban SET coluna = ? WHERE coluna = ?', (destino['nome'], alvo['nome']))
        conn.execute('DELETE FROM whatsapp_kanban_colunas WHERE id = ?', (id,))
        conn.commit()
        flash(f'Coluna "{alvo["nome"]}" excluída. Eventuais cards foram movidos para "{destino["nome"]}".', 'info')
    conn.close()
    return redirect(url_for('whatsapp'))


@app.route('/whatsapp/colunas/reordenar', methods=['POST'])
@login_required
def whatsapp_colunas_reordenar():
    data = request.get_json() or {}
    order = data.get('order')
    conn = get_db()
    if isinstance(order, list) and order:
        for idx, col_id in enumerate(order):
            conn.execute('UPDATE whatsapp_kanban_colunas SET ordem = ? WHERE id = ?', (idx, col_id))
        conn.commit()
        conn.close()
        return jsonify({'ok': True})

    col_id = data.get('id')
    direction = data.get('direction')
    if col_id and direction in ('left', 'right'):
        cols = [dict(r) for r in conn.execute('SELECT id, ordem FROM whatsapp_kanban_colunas ORDER BY ordem ASC, id ASC').fetchall()]
        idx = next((i for i, c in enumerate(cols) if c['id'] == int(col_id)), None)
        if idx is not None:
            swap_idx = idx - 1 if direction == 'left' else idx + 1
            if 0 <= swap_idx < len(cols):
                cols[idx], cols[swap_idx] = cols[swap_idx], cols[idx]
                for i, c in enumerate(cols):
                    conn.execute('UPDATE whatsapp_kanban_colunas SET ordem = ? WHERE id = ?', (i, c['id']))
                conn.commit()
        conn.close()
        return jsonify({'ok': True})

    conn.close()
    return jsonify({'ok': False}), 400


@app.route('/whatsapp/adicionar', methods=['POST'])
@login_required
def whatsapp_adicionar():
    nome = request.form.get('nome', '').strip()
    telefone = request.form.get('telefone', '').strip()
    coluna = request.form.get('coluna', 'Principal')
    ultima_mensagem = request.form.get('ultima_mensagem', '').strip()
    notas = request.form.get('notas', '').strip()
    if nome and telefone:
        conn = get_db()
        conn.execute(
            'INSERT INTO whatsapp_kanban (nome, telefone, coluna, ultima_mensagem, notas) VALUES (?, ?, ?, ?, ?)',
            (nome, telefone, coluna, ultima_mensagem, notas)
        )
        conn.commit()
        conn.close()
        flash('Contato adicionado ao Kanban!', 'success')
    return redirect(url_for('whatsapp'))


@app.route('/whatsapp/editar/<int:id>', methods=['POST'])
@login_required
def whatsapp_editar(id):
    nome = request.form.get('nome', '').strip()
    telefone = request.form.get('telefone', '').strip()
    coluna = request.form.get('coluna', 'Principal')
    ultima_mensagem = request.form.get('ultima_mensagem', '').strip()
    notas = request.form.get('notas', '').strip()
    if nome and telefone:
        conn = get_db()
        conn.execute('''
            UPDATE whatsapp_kanban SET nome = ?, telefone = ?, coluna = ?, ultima_mensagem = ?, notas = ?, atualizado_em = CURRENT_TIMESTAMP
            WHERE id = ?
        ''', (nome, telefone, coluna, ultima_mensagem, notas, id))
        conn.commit()
        conn.close()
        flash('Card atualizado com sucesso!', 'success')
    return redirect(url_for('whatsapp'))


@app.route('/whatsapp/excluir/<int:id>', methods=['POST'])
@login_required
def whatsapp_excluir(id):
    conn = get_db()
    conn.execute('DELETE FROM whatsapp_kanban WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    flash('Card removido do Kanban.', 'info')
    return redirect(url_for('whatsapp'))


@app.route('/whatsapp/mover', methods=['POST'])
@login_required
def whatsapp_mover():
    data = request.get_json() or {}
    card_id = data.get('id')
    nova_coluna = data.get('coluna')
    if card_id and nova_coluna:
        conn = get_db()
        conn.execute('UPDATE whatsapp_kanban SET coluna = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = ?', (nova_coluna, card_id))
        conn.commit()
        conn.close()
        return jsonify({'ok': True})
    return jsonify({'ok': False}), 400


# ==========================================
# RELATÓRIOS
# ==========================================
@app.route('/relatorios')
@login_required
def relatorios():
    conn = get_db()
    # OS por status
    os_status = conn.execute('SELECT status, COUNT(*) as qtd, SUM(valor_total) as total FROM ordens_servico GROUP BY status').fetchall()
    # Faturamento por mês
    fin_resumo = conn.execute('''
        SELECT tipo, status, SUM(valor) as total FROM lancamentos_financeiros GROUP BY tipo, status
    ''').fetchall()
    # Top produtos
    top_produtos = conn.execute('''
        SELECT p.nome, SUM(vi.quantidade) as total_vendido, SUM(vi.subtotal) as faturamento
        FROM vendas_itens vi
        JOIN produtos p ON vi.produto_id = p.id
        GROUP BY p.id ORDER BY total_vendido DESC LIMIT 5
    ''').fetchall()
    conn.close()
    return render_template('relatorios.html', os_status=os_status, fin_resumo=fin_resumo, top_produtos=top_produtos)


# ==========================================
# CONFIGURAÇÕES & USUÁRIOS & BACKUP
# ==========================================
@app.route('/configuracoes', methods=['GET', 'POST'])
@login_required
def configuracoes():
    conn = get_db()
    if request.method == 'POST':
        nome_fantasia = request.form.get('nome_fantasia', 'Spider Tech').strip()
        razao_social = request.form.get('razao_social', '').strip()
        cnpj = request.form.get('cnpj', '').strip()
        telefone = request.form.get('telefone', '').strip()
        whatsapp = request.form.get('whatsapp', '').strip()
        email = request.form.get('email', '').strip()
        endereco = request.form.get('endereco', '').strip()
        cidade = request.form.get('cidade', '').strip()
        uf = request.form.get('uf', '').strip()
        termo_garantia = request.form.get('termo_garantia', '').strip()

        conn.execute('''
            UPDATE configuracoes_empresa SET
            nome_fantasia = ?, razao_social = ?, cnpj = ?, telefone = ?, whatsapp = ?,
            email = ?, endereco = ?, cidade = ?, uf = ?, termo_garantia = ?
            WHERE id = 1
        ''', (nome_fantasia, razao_social, cnpj, telefone, whatsapp, email, endereco, cidade, uf, termo_garantia))
        conn.commit()
        flash('Configurações da empresa atualizadas!', 'success')

    empresa = conn.execute('SELECT * FROM configuracoes_empresa WHERE id = 1').fetchone()
    usuarios = conn.execute('SELECT id, nome, email, cargo, telefone, ativo FROM usuarios').fetchall()
    conn.close()
    return render_template('configuracoes.html', empresa=empresa, usuarios=usuarios)


@app.route('/usuarios/adicionar', methods=['POST'])
@login_required
def usuarios_adicionar():
    nome = request.form.get('nome', '').strip()
    email = request.form.get('email', '').strip()
    senha = request.form.get('senha', '')
    cargo = request.form.get('cargo', 'Técnico')
    telefone = request.form.get('telefone', '').strip()
    if nome and email and senha:
        conn = get_db()
        try:
            conn.execute(
                'INSERT INTO usuarios (nome, email, senha_hash, cargo, telefone) VALUES (?, ?, ?, ?, ?)',
                (nome, email, generate_password_hash(senha), cargo, telefone)
            )
            conn.commit()
            flash('Usuário adicionado com sucesso!', 'success')
        except sqlite3.IntegrityError:
            flash('Este email já está em uso.', 'danger')
        conn.close()
    return redirect(url_for('configuracoes'))


@app.route('/usuarios/editar/<int:id>', methods=['POST'])
@login_required
def usuarios_editar(id):
    nome = request.form.get('nome', '').strip()
    email = request.form.get('email', '').strip()
    senha = request.form.get('senha', '')
    cargo = request.form.get('cargo', 'Técnico').strip()
    telefone = request.form.get('telefone', '').strip()
    ativo = 1 if request.form.get('ativo') == '1' else 0

    if nome and email:
        conn = get_db()
        try:
            if senha:
                conn.execute(
                    'UPDATE usuarios SET nome = ?, email = ?, senha_hash = ?, cargo = ?, telefone = ?, ativo = ? WHERE id = ?',
                    (nome, email, generate_password_hash(senha), cargo, telefone, ativo, id)
                )
            else:
                conn.execute(
                    'UPDATE usuarios SET nome = ?, email = ?, cargo = ?, telefone = ?, ativo = ? WHERE id = ?',
                    (nome, email, cargo, telefone, ativo, id)
                )
            conn.commit()
            flash('Usuário atualizado com sucesso!', 'success')
        except sqlite3.IntegrityError:
            flash('Este email já está em uso por outro usuário.', 'danger')
        conn.close()
    return redirect(url_for('configuracoes'))


@app.route('/usuarios/excluir/<int:id>', methods=['POST'])
@login_required
def usuarios_excluir(id):
    if id == session.get('user_id'):
        flash('Você não pode excluir o usuário que está logado no momento.', 'warning')
        return redirect(url_for('configuracoes'))
    conn = get_db()
    conn.execute('DELETE FROM usuarios WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    flash('Usuário excluído.', 'info')
    return redirect(url_for('configuracoes'))


# ==========================================
# INTEGRAÇÃO REAL WHATSAPP (BAILEYS / QR CODE)
# ==========================================
_whatsapp_proc = None
_whatsapp_lock = threading.Lock()
_last_whatsapp_spawn = 0.0


def _is_whatsapp_port_open():
    try:
        with socket.create_connection(('127.0.0.1', 5001), timeout=0.4):
            return True
    except OSError:
        return False


def ensure_whatsapp_service():
    """Inicia o microserviço Node.js do WhatsApp em background se ainda não estiver ativo."""
    global _whatsapp_proc, _last_whatsapp_spawn
    with _whatsapp_lock:
        if _is_whatsapp_port_open():
            return True
        if _whatsapp_proc is not None and _whatsapp_proc.poll() is None:
            return True
        now = time.time()
        if now - _last_whatsapp_spawn < 8.0:
            return False

        node_bin = shutil.which('node')
        service_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'whatsapp-service')
        server_js = os.path.join(service_dir, 'server.js')
        if not node_bin or not os.path.exists(server_js):
            return False

        try:
            _last_whatsapp_spawn = now
            flags = (
                getattr(subprocess, 'CREATE_NO_WINDOW', 0)
                | getattr(subprocess, 'DETACHED_PROCESS', 0)
                | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0)
            )
            _whatsapp_proc = subprocess.Popen(
                [node_bin, server_js],
                cwd=service_dir,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=flags,
            )
            return True
        except Exception:
            return False


def call_whatsapp_service(endpoint, method='GET', data=None, timeout=8):
    import json
    import urllib.error
    import urllib.request
    url = f'http://127.0.0.1:5001{endpoint}'
    req = urllib.request.Request(
        url,
        headers={'Content-Type': 'application/json'},
        method=method,
        data=json.dumps(data).encode('utf-8') if data else None
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        try:
            return json.loads(e.read().decode('utf-8'))
        except Exception:
            return {'ok': False, 'connected': False, 'error': str(e)}
    except Exception as e:
        if not _is_whatsapp_port_open():
            ensure_whatsapp_service()
        return {'connected': False, 'error': str(e), 'service_offline': True}


@app.route('/whatsapp/api/status')
@login_required
def whatsapp_api_status():
    res = call_whatsapp_service('/status')
    return jsonify(res)


@app.route('/whatsapp/api/send', methods=['POST'])
@login_required
def whatsapp_api_send():
    data = request.get_json() or {}
    res = call_whatsapp_service('/send', method='POST', data=data)
    return jsonify(res)


@app.route('/whatsapp/api/disconnect', methods=['POST'])
@login_required
def whatsapp_api_disconnect():
    res = call_whatsapp_service('/disconnect', method='POST')
    return jsonify(res)


@app.route('/whatsapp/api/contacts')
@login_required
def whatsapp_api_contacts():
    res = call_whatsapp_service('/contacts')
    return jsonify(res)


@app.route('/whatsapp/api/resync-contacts', methods=['POST'])
@login_required
def whatsapp_api_resync_contacts():
    res = call_whatsapp_service('/resync-contacts', method='POST', timeout=25)
    return jsonify(res)


@app.route('/whatsapp/api/start-chat', methods=['POST'])
@login_required
def whatsapp_api_start_chat():
    data = request.get_json() or {}
    res = call_whatsapp_service('/start-chat', method='POST', data=data, timeout=15)
    return jsonify(res)


def _norm_br_digits(raw):
    d = ''.join(ch for ch in str(raw or '') if ch.isdigit())
    if len(d) in (10, 11) and not d.startswith('55'):
        d = '55' + d
    if d.startswith('55') and len(d) == 13 and d[4] == '9':
        return d[:4] + d[5:]
    return d


@app.route('/whatsapp/api/todos-contatos')
@login_required
def whatsapp_api_todos_contatos():
    wpp_contacts = call_whatsapp_service('/contacts')
    if not isinstance(wpp_contacts, list):
        wpp_contacts = []

    merged = {}
    for c in wpp_contacts:
        key = _norm_br_digits(c.get('phone') or c.get('id')) or c.get('id')
        if key:
            merged[key] = {
                'id': c.get('id') or '',
                'name': c.get('name') or c.get('phone') or '',
                'phone': c.get('phone') or '',
                'source': 'Agenda'
            }

    conn = get_db()
    cli_rows = conn.execute("SELECT id, nome, telefone FROM clientes WHERE telefone IS NOT NULL AND TRIM(telefone) != '' ORDER BY nome ASC").fetchall()
    conn.close()
    for r in cli_rows:
        key = _norm_br_digits(r['telefone'])
        if key and key not in merged:
            digits = ''.join(ch for ch in r['telefone'] if ch.isdigit())
            if len(digits) in (10, 11) and not digits.startswith('55'):
                digits = '55' + digits
            merged[key] = {
                'id': f'{digits}@s.whatsapp.net',
                'name': r['nome'],
                'phone': r['telefone'],
                'source': 'Sistema'
            }

    result = sorted(merged.values(), key=lambda x: (x.get('name') or '').lower())
    return jsonify(result)


# ==========================================
# GOOGLE CONTACTS OAUTH 2.0 & PEOPLE API
# ==========================================
def _ensure_google_table(conn):
    conn.execute('''
        CREATE TABLE IF NOT EXISTS google_contacts_auth (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            client_id TEXT DEFAULT '',
            client_secret TEXT DEFAULT '',
            access_token TEXT DEFAULT '',
            refresh_token TEXT DEFAULT '',
            token_expiry INTEGER DEFAULT 0,
            google_email TEXT DEFAULT '',
            atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')
    conn.execute('INSERT OR IGNORE INTO google_contacts_auth (id) VALUES (1)')
    conn.commit()


def _get_google_row():
    conn = get_db()
    _ensure_google_table(conn)
    row = conn.execute('SELECT * FROM google_contacts_auth WHERE id = 1').fetchone()
    conn.close()
    return dict(row) if row else {}


def _get_google_credentials():
    row = _get_google_row()
    cid = (row.get('client_id') or os.environ.get('GOOGLE_CLIENT_ID') or '').strip()
    csec = (row.get('client_secret') or os.environ.get('GOOGLE_CLIENT_SECRET') or '').strip()
    return cid, csec, row


def _get_valid_google_token():
    import json
    import urllib.request
    cid, csec, row = _get_google_credentials()
    token = (row.get('access_token') or '').strip()
    refresh = (row.get('refresh_token') or '').strip()
    expiry = int(row.get('token_expiry') or 0)

    if not token and not refresh:
        return None
    if token and expiry > int(time.time()) + 60:
        return token
    if not refresh or not cid or not csec:
        return token or None

    body = urllib.parse.urlencode({
        'client_id': cid,
        'client_secret': csec,
        'refresh_token': refresh,
        'grant_type': 'refresh_token',
    }).encode('utf-8')
    req = urllib.request.Request(
        'https://oauth2.googleapis.com/token',
        data=body,
        headers={'Content-Type': 'application/x-www-form-urlencoded'},
        method='POST'
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            payload = json.loads(resp.read().decode('utf-8'))
            new_token = payload.get('access_token')
            new_exp = int(time.time()) + int(payload.get('expires_in', 3600))
            if new_token:
                conn = get_db()
                conn.execute(
                    'UPDATE google_contacts_auth SET access_token = ?, token_expiry = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = 1',
                    (new_token, new_exp)
                )
                conn.commit()
                conn.close()
                return new_token
    except Exception:
        pass
    return None


def _google_people_create_contact(nome, telefone, email=''):
    import json
    import urllib.request
    token = _get_valid_google_token()
    if not token:
        return False, 'Conta Google não vinculada.'

    parts = nome.strip().split(None, 1)
    given = parts[0] if parts else nome.strip()
    family = parts[1] if len(parts) > 1 else ''

    digits = ''.join(ch for ch in telefone if ch.isdigit())
    if len(digits) in (10, 11) and not digits.startswith('55'):
        digits = '55' + digits
    phone_val = f'+{digits}' if digits else telefone

    person = {
        'names': [{'givenName': given, 'familyName': family}],
        'phoneNumbers': [{'value': phone_val, 'type': 'mobile'}]
    }
    if email:
        person['emailAddresses'] = [{'value': email.strip()}]

    req = urllib.request.Request(
        'https://people.googleapis.com/v1/people:createContact',
        data=json.dumps(person).encode('utf-8'),
        headers={
            'Authorization': f'Bearer {token}',
            'Content-Type': 'application/json'
        },
        method='POST'
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            resp.read()
            return True, ''
    except Exception as e:
        return False, str(e)


def _google_people_import_contacts():
    import json
    import urllib.request
    token = _get_valid_google_token()
    if not token:
        return 0, 'Conta Google não conectada.'

    collected = []
    page_token = ''
    try:
        for _ in range(5):
            qs = 'personFields=names,phoneNumbers&pageSize=1000'
            if page_token:
                qs += '&pageToken=' + urllib.parse.quote(page_token)
            req = urllib.request.Request(
                f'https://people.googleapis.com/v1/people/me/connections?{qs}',
                headers={'Authorization': f'Bearer {token}'}
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                data = json.loads(resp.read().decode('utf-8'))
            for p in data.get('connections') or []:
                names = p.get('names') or []
                phones = p.get('phoneNumbers') or []
                if not names or not phones:
                    continue
                disp_name = (names[0].get('displayName') or names[0].get('givenName') or '').strip()
                if not disp_name:
                    continue
                for ph in phones:
                    val = (ph.get('canonicalForm') or ph.get('value') or '').strip()
                    if val:
                        collected.append({'name': disp_name, 'phone': val})
            page_token = data.get('nextPageToken') or ''
            if not page_token:
                break
    except Exception as e:
        return 0, str(e)

    if collected:
        res = call_whatsapp_service('/upsert-contact', method='POST', data={'contacts': collected}, timeout=25)
        return int(res.get('imported') or len(collected)), ''
    return 0, ''


@app.route('/google/status')
@login_required
def google_status():
    cid, csec, row = _get_google_credentials()
    token = _get_valid_google_token()
    return jsonify({
        'connected': bool(token),
        'email': row.get('google_email') or '',
        'has_client_id': bool(cid),
        'has_credentials': bool(cid and csec),
        'client_id': cid,
        'origin': request.host_url.rstrip('/'),
        'redirect_uri': url_for('google_callback', _external=True)
    })


@app.route('/google/token', methods=['POST'])
@login_required
def google_save_gis_token():
    """Recebe o access_token diretamente do popup oficial 'Fazer login com o Google' (Google Identity Services)."""
    import json
    import urllib.request
    data = request.get_json() or {}
    access_token = (data.get('access_token') or '').strip()
    expires_in = int(data.get('expires_in') or 3600)
    if not access_token:
        return jsonify({'ok': False, 'error': 'Token Google ausente.'}), 400

    email = ''
    try:
        ureq = urllib.request.Request(
            'https://www.googleapis.com/oauth2/v3/userinfo',
            headers={'Authorization': f'Bearer {access_token}'}
        )
        with urllib.request.urlopen(ureq, timeout=10) as uresp:
            uinfo = json.loads(uresp.read().decode('utf-8'))
            email = uinfo.get('email') or uinfo.get('name') or 'Conta Google'
    except Exception:
        email = 'Conta Google'

    expiry = int(time.time()) + expires_in
    conn = get_db()
    _ensure_google_table(conn)
    conn.execute('''
        UPDATE google_contacts_auth
        SET access_token = ?, token_expiry = ?, google_email = ?, atualizado_em = CURRENT_TIMESTAMP
        WHERE id = 1
    ''', (access_token, expiry, email))
    conn.commit()
    conn.close()

    imported, sync_err = _google_people_import_contacts()
    return jsonify({'ok': True, 'email': email, 'imported': imported, 'warning': sync_err})


@app.route('/google/credentials', methods=['POST'])
@login_required
def google_save_credentials():
    import json
    data = request.get_json() or {}
    cid = (data.get('client_id') or '').strip()
    csec = (data.get('client_secret') or '').strip()
    raw_json = (data.get('credentials_json') or '').strip()

    if raw_json:
        try:
            parsed = json.loads(raw_json)
            block = parsed.get('web') or parsed.get('installed') or parsed
            cid = (block.get('client_id') or cid).strip()
            csec = (block.get('client_secret') or csec).strip()
        except Exception:
            return jsonify({'ok': False, 'error': 'JSON de credenciais inválido.'}), 400

    if not cid:
        return jsonify({'ok': False, 'error': 'Informe o Client ID do Google.'}), 400

    conn = get_db()
    _ensure_google_table(conn)
    conn.execute(
        'UPDATE google_contacts_auth SET client_id = ?, client_secret = ?, atualizado_em = CURRENT_TIMESTAMP WHERE id = 1',
        (cid, csec)
    )
    conn.commit()
    conn.close()
    return jsonify({'ok': True, 'client_id': cid, 'login_url': url_for('google_login', popup='1')})


@app.route('/google/login')
@login_required
def google_login():
    cid, csec, _ = _get_google_credentials()
    if not cid:
        flash('Configure o Client ID do Google em Configurações para habilitar o Login com o Google.', 'warning')
        return redirect(url_for('configuracoes'))

    if request.args.get('popup') == '1':
        session['google_popup'] = True

    params = urllib.parse.urlencode({
        'client_id': cid,
        'redirect_uri': url_for('google_callback', _external=True),
        'response_type': 'code',
        'scope': 'openid email profile https://www.googleapis.com/auth/contacts',
        'access_type': 'offline',
        'prompt': 'select_account consent',
    })
    return redirect(f'https://accounts.google.com/o/oauth2/v2/auth?{params}')


@app.route('/google/callback')
@login_required
def google_callback():
    import json
    import urllib.request
    is_popup = session.pop('google_popup', False)
    code = request.args.get('code')
    err = request.args.get('error')
    if err or not code:
        if is_popup:
            return '<script>window.close();</script>'
        flash(f'Login com o Google cancelado: {err or "sem código"}', 'warning')
        return redirect(url_for('whatsapp'))

    cid, csec, row = _get_google_credentials()
    body = urllib.parse.urlencode({
        'code': code,
        'client_id': cid,
        'client_secret': csec,
        'redirect_uri': url_for('google_callback', _external=True),
        'grant_type': 'authorization_code',
    }).encode('utf-8')

    req = urllib.request.Request(
        'https://oauth2.googleapis.com/token',
        data=body,
        headers={'Content-Type': 'application/x-www-form-urlencoded'},
        method='POST'
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            tok = json.loads(resp.read().decode('utf-8'))
        access_token = tok.get('access_token') or ''
        refresh_token = tok.get('refresh_token') or row.get('refresh_token') or ''
        expiry = int(time.time()) + int(tok.get('expires_in', 3600))

        email = ''
        try:
            ureq = urllib.request.Request(
                'https://www.googleapis.com/oauth2/v2/userinfo',
                headers={'Authorization': f'Bearer {access_token}'}
            )
            with urllib.request.urlopen(ureq, timeout=10) as uresp:
                uinfo = json.loads(uresp.read().decode('utf-8'))
                email = uinfo.get('email') or ''
        except Exception:
            pass

        conn = get_db()
        _ensure_google_table(conn)
        conn.execute('''
            UPDATE google_contacts_auth
            SET access_token = ?, refresh_token = ?, token_expiry = ?, google_email = ?, atualizado_em = CURRENT_TIMESTAMP
            WHERE id = 1
        ''', (access_token, refresh_token, expiry, email))
        conn.commit()
        conn.close()

        imported, sync_err = _google_people_import_contacts()
        if is_popup:
            return '''<!DOCTYPE html><html><body><script>
                if (window.opener) { window.opener.postMessage({ type: 'GOOGLE_AUTH_DONE' }, '*'); }
                window.close();
            </script><p>Conta Google conectada! Fechando janela...</p></body></html>'''
        if sync_err:
            flash(f'Conta Google ({email}) vinculada, mas houve aviso ao importar contatos: {sync_err}', 'warning')
        else:
            flash(f'Conta Google ({email}) vinculada! {imported} contatos sincronizados com o WhatsApp.', 'success')
    except Exception as e:
        if is_popup:
            return f'<script>alert("Erro ao conectar Google: {str(e)}"); window.close();</script>'
        flash(f'Erro ao concluir vínculo com Google: {e}', 'danger')

    return redirect(url_for('whatsapp'))


@app.route('/google/sync', methods=['POST'])
@login_required
def google_sync():
    imported, err = _google_people_import_contacts()
    if err:
        return jsonify({'ok': False, 'error': err}), 400
    return jsonify({'ok': True, 'imported': imported})


@app.route('/google/disconnect', methods=['POST'])
@login_required
def google_disconnect():
    conn = get_db()
    _ensure_google_table(conn)
    conn.execute("UPDATE google_contacts_auth SET access_token = '', refresh_token = '', token_expiry = 0, google_email = '' WHERE id = 1")
    conn.commit()
    conn.close()
    return jsonify({'ok': True})


@app.route('/whatsapp/api/criar-contato', methods=['POST'])
@login_required
def whatsapp_api_criar_contato():
    data = request.get_json() or {}
    nome = (data.get('nome') or '').strip()
    telefone = (data.get('telefone') or '').strip()
    email = (data.get('email') or '').strip()
    salvar_cliente = bool(data.get('salvar_cliente', True))

    if not nome or not telefone:
        return jsonify({'ok': False, 'error': 'Nome e telefone são obrigatórios.'}), 400

    res_wpp = call_whatsapp_service('/upsert-contact', method='POST', data={'name': nome, 'phone': telefone}, timeout=15)
    if not res_wpp.get('ok'):
        return jsonify({'ok': False, 'error': res_wpp.get('error') or 'Falha ao registrar contato no WhatsApp.'}), 400

    google_synced = False
    google_error = ''
    if _get_valid_google_token():
        google_synced, google_error = _google_people_create_contact(nome, telefone, email)

    if salvar_cliente:
        conn = get_db()
        norm_new = _norm_br_digits(telefone)
        existing = conn.execute('SELECT id, telefone FROM clientes').fetchall()
        already = any(_norm_br_digits(r['telefone']) == norm_new for r in existing if r['telefone'])
        if not already:
            conn.execute(
                "INSERT INTO clientes (nome, tipo, telefone, email) VALUES (?, 'Cliente', ?, ?)",
                (nome, telefone, email)
            )
            conn.commit()
        conn.close()

    return jsonify({
        'ok': True,
        'jid': res_wpp.get('jid'),
        'contact': res_wpp.get('contact'),
        'google_synced': google_synced,
        'google_error': google_error
    })


@app.route('/whatsapp/api/chats')
@login_required
def whatsapp_api_chats():
    res = call_whatsapp_service('/chats')
    return jsonify(res)


@app.route('/whatsapp/api/messages/<path:jid>')
@login_required
def whatsapp_api_messages(jid):
    encoded = urllib.parse.quote(jid, safe='')
    res = call_whatsapp_service(f'/messages/{encoded}')
    return jsonify(res)


@app.route('/whatsapp/api/media/<path:msg_id>')
@login_required
def whatsapp_api_media(msg_id):
    import urllib.request
    encoded = urllib.parse.quote(msg_id, safe='')
    qs = '?download=1' if request.args.get('download') == '1' else ''
    url = f'http://127.0.0.1:5001/media/{encoded}{qs}'
    req_headers = {}
    if 'Range' in request.headers:
        req_headers['Range'] = request.headers['Range']
    req = urllib.request.Request(url, headers=req_headers)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            data = resp.read()
            ctype = resp.headers.get('Content-Type', 'application/octet-stream')
            headers = {}
            for h in ('Content-Disposition', 'Content-Range', 'Accept-Ranges', 'Content-Length'):
                val = resp.headers.get(h)
                if val:
                    headers[h] = val
            return Response(data, status=resp.status, mimetype=ctype, headers=headers)
    except Exception as e:
        return jsonify({'ok': False, 'error': str(e)}), 404


@app.route('/whatsapp/api/send-media', methods=['POST'])
@login_required
def whatsapp_api_send_media():
    data = request.get_json() or {}
    res = call_whatsapp_service('/send-media', method='POST', data=data, timeout=25)
    return jsonify(res)


@app.route('/whatsapp/api/avatar/<path:jid>')
@login_required
def whatsapp_api_avatar(jid):
    import urllib.request
    encoded = urllib.parse.quote(jid, safe='')
    url = f'http://127.0.0.1:5001/avatar/{encoded}'
    try:
        with urllib.request.urlopen(url, timeout=8) as resp:
            data = resp.read()
            ctype = resp.headers.get('Content-Type', 'image/jpeg')
            return Response(data, status=200, mimetype=ctype, headers={'Cache-Control': 'public, max-age=3600'})
    except Exception:
        return Response(status=404)


# ==========================================
# APIs DE SUGESTÃO E AUTOCOMPLETE
# ==========================================
@app.route('/api/sugestoes/global')
@login_required
def api_sugestoes_global():
    q = request.args.get('q', '').strip()
    if not q:
        return jsonify({'clientes': [], 'produtos': [], 'os': []})
    
    conn = get_db()
    term = f'%{q}%'
    is_num = q if q.isdigit() else -1

    clientes = conn.execute('''
        SELECT id, nome, telefone, documento, tipo 
        FROM clientes 
        WHERE nome LIKE ? OR telefone LIKE ? OR documento LIKE ? OR id = ?
        ORDER BY nome ASC LIMIT 5
    ''', (term, term, term, is_num)).fetchall()

    produtos = conn.execute('''
        SELECT id, nome, codigo_barras, preco_venda, estoque, unidade 
        FROM produtos 
        WHERE nome LIKE ? OR codigo_barras LIKE ? OR id = ?
        ORDER BY nome ASC LIMIT 5
    ''', (term, term, is_num)).fetchall()

    os_list = conn.execute('''
        SELECT o.id, o.equipamento, o.marca_modelo, o.status, o.valor_total, c.nome as cliente_nome
        FROM ordens_servico o
        JOIN clientes c ON o.cliente_id = c.id
        WHERE o.equipamento LIKE ? OR o.marca_modelo LIKE ? OR c.nome LIKE ? OR o.id = ?
        ORDER BY o.id DESC LIMIT 5
    ''', (term, term, term, is_num)).fetchall()

    conn.close()

    return jsonify({
        'clientes': [dict(c) for c in clientes],
        'produtos': [dict(p) for p in produtos],
        'os': [dict(o) for o in os_list]
    })


@app.route('/api/sugestoes/clientes')
@login_required
def api_sugestoes_clientes():
    q = request.args.get('q', '').strip()
    if not q:
        return jsonify([])
    conn = get_db()
    term = f'%{q}%'
    is_num = q if q.isdigit() else -1
    rows = conn.execute('''
        SELECT id, nome, telefone, documento, tipo, cidade, uf
        FROM clientes
        WHERE nome LIKE ? OR telefone LIKE ? OR documento LIKE ? OR id = ?
        ORDER BY nome ASC LIMIT 8
    ''', (term, term, term, is_num)).fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route('/api/sugestoes/produtos')
@login_required
def api_sugestoes_produtos():
    q = request.args.get('q', '').strip()
    if not q:
        return jsonify([])
    conn = get_db()
    term = f'%{q}%'
    is_num = q if q.isdigit() else -1
    rows = conn.execute('''
        SELECT id, nome, codigo_barras, categoria, preco_venda, estoque, unidade
        FROM produtos
        WHERE nome LIKE ? OR codigo_barras LIKE ? OR id = ?
        ORDER BY nome ASC LIMIT 8
    ''', (term, term, is_num)).fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route('/backup')
@login_required
def backup():
    return send_file(DB_PATH, as_attachment=True, download_name=f'spider_tech_backup_{datetime.now().strftime("%Y%m%d_%H%M%S")}.db')


if __name__ == '__main__':
    if os.environ.get('WERKZEUG_RUN_MAIN') == 'true':
        ensure_whatsapp_service()
    app.run(host='127.0.0.1', port=5000, debug=False)
